using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.CompilerServices;
using ExtensibleSaveFormat;
using KKAPI;
using KKAPI.Chara;
using KKAPI.Studio.SaveLoad;
using KKAPI.Utilities;
using StudioEX.Bridge.Net;
using Studio;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// The shape editor's work, saved on the character card (so also in a scene, which keeps its characters' cards) under
    /// our own data key, and clothes' sculpting on the outfit card. Our own format; nothing of another mod's is read.
    /// </summary>
    internal sealed partial class ShapeApi
    {
        private const string DataKey = StudioBridgePlugin.GUID + ".sculpt";
        private const int Version = 10;

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void RegisterSaving()
        {
            CharacterApi.RegisterExtraBehaviour<SculptCharaData>(DataKey);
            StudioSaveLoadApi.RegisterExtraBehaviour<SculptSceneData>(DataKey);
        }

        /// <summary>The map's sculpting from a loaded scene, waiting for its map to be there: (map number, sculpting).</summary>
        private static KeyValuePair<int, CharaShape>? _mapPending;

        /// <summary>Studio items' and the map's sculpting, saved with the scene (characters keep theirs on their cards).</summary>
        private sealed class SculptSceneData : SceneCustomFunctionController
        {
            protected override void OnSceneSave()
            {
                var data = new Dictionary<string, object>();
                foreach (var kv in Shapes)
                {
                    if (kv.Key == null || kv.Key is ChaControl || kv.Value.Layers.Count == 0 && kv.Value.Masks.Count == 0 && kv.Value.Drips.Count == 0 && !kv.Value.Data.Values.Any(d => d.AnyWet()) || kv.Value.Drips.Count == 0 && !kv.Value.Data.Values.Any(d => d.Any() || d.AnyMask() || d.AnyWet())) continue;
                    if (kv.Key == MapRoot)
                    {
                        int no = Singleton<Map>.Instance?.no ?? -1;
                        data["map"] = Write(kv.Value, null);
                        data["mapNo"] = no;
                        continue;
                    }
                    var oci = OciOf(kv.Key);
                    if (oci != null) data["item" + oci.objectInfo.dicKey] = Write(kv.Value, null);
                }
                SetExtendedData(data.Count == 0 ? null : new PluginData { version = Version, data = data });
            }

            protected override void OnSceneLoad(SceneOperationKind operation, ReadOnlyDictionary<int, ObjectCtrlInfo> loadedItems)
            {
                if (operation == SceneOperationKind.Clear) return;
                PluginData d;
                try { d = GetExtendedData(); }
                catch { return; }
                if (d?.data == null) return;
                foreach (var kv in d.data)
                {
                    try
                    {
                        if (!(kv.Value is byte[] bytes)) continue;
                        if (kv.Key == "map")
                        {
                            if (operation == SceneOperationKind.Import) continue; // an import keeps the map that's there
                            int no = d.data.TryGetValue("mapNo", out var n) ? Convert.ToInt32(n) : -1;
                            _mapPending = new KeyValuePair<int, CharaShape>(no, Read(bytes));
                            continue;
                        }
                        if (!kv.Key.StartsWith("item", StringComparison.Ordinal) || !int.TryParse(kv.Key.Substring(4), out int key)) continue;
                        if (!loadedItems.TryGetValue(key, out var oci) || !(oci is OCIItem it) || it.objectItem == null) continue;
                        var cs = Read(bytes);
                        cs.Cha = it.objectItem.transform;
                        cs.Bind = true;
                        Shapes[cs.Cha] = cs;
                    }
                    catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Couldn't read a scene's sculpting: " + e.Message); }
                }
            }
        }

        /// <summary>A loaded scene's map sculpting, once its map is there (KeepUp).</summary>
        private static void BindMap()
        {
            if (_mapPending == null) return;
            var root = MapRoot;
            int no = -1;
            try { no = Singleton<Map>.Instance?.no ?? -1; } catch { }
            if (root == null || no != _mapPending.Value.Key) return;
            var cs = _mapPending.Value.Value;
            _mapPending = null;
            cs.Cha = root;
            cs.Bind = true;
            Shapes[root] = cs;
        }

        private sealed class SculptCharaData : CharaCustomFunctionController
        {
            protected override void OnCardBeingSaved(GameMode currentGameMode)
            {
                var cs = ShapeOf(ChaControl, false);
                if (cs == null || cs.Layers.Count == 0 && cs.Masks.Count == 0 && cs.WetLayers.Count == 0 && cs.Drips.Count == 0 && !cs.Data.Values.Any(d => d.AnyWet())) { SetExtendedData(null); return; }
                SetExtendedData(new PluginData { version = Version, data = new Dictionary<string, object> { { "sculpt", Write(cs, null) } } });
            }

            protected override void OnReload(GameMode currentGameMode, bool maintainState)
            {
                if (maintainState) return;
                CharaShape cs = null;
                try
                {
                    var d = GetExtendedData();
                    if (d?.data != null && d.data.TryGetValue("sculpt", out var raw) && raw is byte[] bytes) cs = Read(bytes);
                }
                catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Couldn't read a character's sculpting: " + e.Message); }
                // the meshes it was on are gone with the old character
                foreach (var p in Parts.Values.Where(x => x.Cha == ChaControl).ToList()) { if (p.Copy != null) Destroy(p.Copy); Parts.Remove(p.Renderer); }
                if (cs == null && Set.KeepOnReplace && Shapes.TryGetValue(ChaControl, out var was) && was.Layers.Count > 0)
                {
                    // a character replaced by one with no sculpting of its own: it keeps the body's and hair's (where the
                    // meshes match: a different body's points are left alone)
                    cs = was.CloneState();
                    foreach (var k in cs.Data.Keys.Where(k => k.StartsWith("outfit", StringComparison.Ordinal)).ToList()) cs.Data.Remove(k);
                }
                if (cs == null) { Shapes.Remove(ChaControl); return; }
                cs.Cha = ChaControl;
                cs.Bind = true;
                Shapes[ChaControl] = cs; // put on its meshes shortly (KeepUp), once they're built
            }

            // the character maker's own outfit saving and loading (KKAPI tells us there; Studio's outfit cards go
            // through OutfitData / FromOutfit from our outfit commands)
            protected override void OnCoordinateBeingSaved(ChaFileCoordinate coordinate) => SetCoordinateExtendedData(coordinate, OutfitData(ChaControl));

            protected override void OnCoordinateBeingLoaded(ChaFileCoordinate coordinate, bool maintainState)
            {
                if (!maintainState) FromOutfit(ChaControl, GetCoordinateExtendedData(coordinate));
            }
        }

        /// <summary>The clothes' sculpting of the outfit worn now, for an outfit card (null: none).</summary>
        internal static PluginData OutfitData(ChaControl cha)
        {
            var cs = ShapeOf(cha, false);
            string prefix = "outfit" + cha.fileStatus.coordinateType + ":";
            if (cs == null || !cs.Data.Any(kv => kv.Key.StartsWith(prefix, StringComparison.Ordinal) && kv.Value.Any())) return null;
            return new PluginData { version = Version, data = new Dictionary<string, object> { { "sculpt", Write(cs, prefix) } } };
        }

        /// <summary>An outfit card put on: its clothes' sculpting replaces what the outfit worn had (layers matched by name).</summary>
        internal static void FromOutfit(ChaControl cha, PluginData d)
        {
            try
            {
                var cs = ShapeOf(cha, true);
                string prefix = "outfit" + cha.fileStatus.coordinateType + ":";
                foreach (var k in cs.Data.Keys.Where(k => k.StartsWith(prefix, StringComparison.Ordinal)).ToList()) cs.Data.Remove(k);
                if (d?.data != null && d.data.TryGetValue("sculpt", out var raw) && raw is byte[] bytes)
                {
                    var got = Read(bytes);
                    var ids = new Dictionary<int, int>();
                    foreach (var l in got.Layers)
                    {
                        var mine = cs.Layers.FirstOrDefault(x => x.Name == l.Name);
                        if (mine == null) { mine = l.Clone(); mine.Id = cs.NextId++; cs.Layers.Add(mine); }
                        ids[l.Id] = mine.Id;
                    }
                    foreach (var kv in got.Data)
                    {
                        var pd = new PartData { Vertices = kv.Value.Vertices };
                        foreach (var x in kv.Value.Delta) if (ids.TryGetValue(x.Key, out int id)) pd.Delta[id] = x.Value;
                        foreach (var x in kv.Value.Follow) if (ids.TryGetValue(x.Key, out int id)) pd.Follow[id] = x.Value;
                        pd.Hidden = kv.Value.Hidden;
                        pd.Subdiv = kv.Value.Subdiv;
                        pd.SubSmooth = kv.Value.SubSmooth;
                        cs.Data[prefix + kv.Key] = pd;
                    }
                }
                cs.Bind = true;
                Changed(cha);
            }
            catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Couldn't read an outfit's sculpting: " + e.Message); }
        }

        /// <summary>Before an outfit card is written from what a character wears: its clothes' sculpting goes on the card.</summary>
        [MethodImpl(MethodImplOptions.NoInlining)]
        internal static void OntoOutfitCard(ChaControl cha, ChaFileCoordinate coord) => ExtendedSave.SetExtendedDataById(coord, DataKey, OutfitData(cha));

        /// <summary>After an outfit card was read into a character's outfit: the sculpting it carries.</summary>
        [MethodImpl(MethodImplOptions.NoInlining)]
        internal static void FromOutfitCard(ChaControl cha, ChaFileCoordinate coord) => FromOutfit(cha, ExtendedSave.GetExtendedDataById(coord, DataKey));

        // ------------------------------------------------------------------ the format

        /// <summary>
        /// Layers (id, name, weight, mute, solo, driver), then per mesh: its key, vertex count and each layer's offsets as
        /// (vertex, x, y, z) for the vertices that moved — own and following. prefix: only those meshes, keys without it.
        /// </summary>
        private static byte[] Write(CharaShape cs, string prefix)
        {
            using (var ms = new MemoryStream())
            using (var w = new BinaryWriter(ms))
            {
                w.Write(Version);
                w.Write(cs.Active);
                w.Write(cs.NextId);
                // masks are an editing aid of the character's own: not on outfit cards
                var data = cs.Data.Where(kv => (kv.Value.Any() || prefix == null && (kv.Value.AnyMask() || kv.Value.AnyWet())) && (prefix == null || kv.Key.StartsWith(prefix, StringComparison.Ordinal))).ToList();
                var used = prefix == null ? null : new HashSet<int>(data.SelectMany(kv => kv.Value.Delta.Keys.Concat(kv.Value.Follow.Keys)));
                var layers = cs.Layers.Where(l => used == null || used.Contains(l.Id)).ToList();
                w.Write(layers.Count);
                foreach (var l in layers)
                {
                    w.Write(l.Id);
                    w.Write(l.Name ?? "");
                    w.Write(l.Weight);
                    w.Write(l.Mute);
                    w.Write(l.Solo);
                    w.Write(l.Driver != null);
                    if (l.Driver != null)
                    {
                        var d = l.Driver;
                        w.Write(d.Joint ?? "");
                        w.Write(d.Axis);
                        w.Write(d.Sign);
                        w.Write(d.Rest);
                        w.Write(d.From);
                        w.Write(d.To);
                        w.Write(d.Smooth);
                        w.Write(d.Kind ?? "turn");
                        w.Write(d.Slot);
                        w.Write(d.States);
                        w.Write(d.OutfitOnly);
                    }
                }
                // version 6: the masks (id, name, colour, strength, on, shown)
                var masks = prefix == null ? cs.Masks : new List<MaskLayer>();
                w.Write(cs.MaskActive);
                w.Write(cs.NextMask);
                w.Write(masks.Count);
                foreach (var m in masks)
                {
                    w.Write(m.Id);
                    w.Write(m.Name ?? "");
                    w.Write(m.Color.r);
                    w.Write(m.Color.g);
                    w.Write(m.Color.b);
                    w.Write(m.Strength);
                    w.Write(m.On);
                    w.Write(m.Shown);
                }
                // version 9: the liquids and drips (the character's own, so not on outfit cards)
                var liquids = prefix == null ? cs.WetLayers : new List<WetLayer>();
                w.Write(cs.WetActive);
                w.Write(cs.NextWet);
                w.Write(liquids.Count);
                foreach (var l in liquids)
                {
                    w.Write(l.Id);
                    w.Write(l.Name ?? "");
                    w.Write(l.Color.r); w.Write(l.Color.g); w.Write(l.Color.b);
                    w.Write(l.Opacity);
                    w.Write(l.Gloss);
                    w.Write(l.Darken);
                    w.Write(l.Amount);
                    w.Write(l.Shown);
                }
                var drips = prefix == null ? cs.Drips : new List<Drip>();
                w.Write(cs.DripRun);
                w.Write(cs.DripFlow);
                w.Write(cs.DripLength);
                w.Write(cs.DripWidth);
                w.Write(cs.NextDrip);
                w.Write(drips.Count);
                foreach (var d in drips)
                {
                    w.Write(d.Id);
                    w.Write(d.Layer);
                    w.Write(d.Key ?? "");
                    w.Write(d.Face);
                    w.Write(d.Bary.x); w.Write(d.Bary.y); w.Write(d.Bary.z);
                    w.Write(d.Length);
                    w.Write(d.Width);
                    w.Write(d.Speed);
                    w.Write(d.Start);
                    w.Write(d.Seed);
                }
                w.Write(data.Count);
                foreach (var kv in data)
                {
                    w.Write(prefix == null ? kv.Key : kv.Key.Substring(prefix.Length));
                    w.Write(kv.Value.Vertices);
                    WriteMap(w, kv.Value.Delta);
                    WriteMap(w, kv.Value.Follow);
                    w.Write(kv.Value.Hidden.Count);
                    foreach (int f in kv.Value.Hidden) w.Write(f);
                    w.Write(kv.Value.Subdiv);
                    w.Write(kv.Value.SubSmooth);
                    var mks = kv.Value.Masks.Where(x => x.Value != null && masks.Any(m => m.Id == x.Key) && x.Value.Any(v => v > 0f)).ToList();
                    w.Write(mks.Count);
                    foreach (var x in mks)
                    {
                        var mk = x.Value;
                        w.Write(x.Key);
                        w.Write(mk.Count(v => v > 0f));
                        for (int i = 0; i < mk.Length; i++) if (mk[i] > 0f) { w.Write(i); w.Write(mk[i]); }
                    }
                    // version 10: wetness, per liquid — a texture over the part (packed), or per point (from before, not yet read)
                    var wets = prefix == null ? kv.Value.Wets.Where(x => x.Value != null && liquids.Any(l => l.Id == x.Key) && x.Value.Any()).ToList() : new List<KeyValuePair<int, WetMap>>();
                    var olds = prefix == null ? kv.Value.WetsOld.Where(x => x.Value != null && !kv.Value.Wets.ContainsKey(x.Key) && liquids.Any(l => l.Id == x.Key) && x.Value.Any(v => v > 0f)).ToList() : new List<KeyValuePair<int, float[]>>();
                    w.Write(wets.Count + olds.Count);
                    foreach (var x in wets)
                    {
                        w.Write(x.Key);
                        w.Write((byte)1);
                        w.Write(x.Value.W);
                        w.Write(x.Value.H);
                        var packed = PackBytes(x.Value.Data);
                        w.Write(packed.Length);
                        w.Write(packed);
                    }
                    foreach (var x in olds)
                    {
                        w.Write(x.Key);
                        w.Write((byte)0);
                        w.Write(x.Value.Count(v => v > 0f));
                        for (int i = 0; i < x.Value.Length; i++) if (x.Value[i] > 0f) { w.Write(i); w.Write(x.Value[i]); }
                    }
                }
                return ms.ToArray();
            }
        }

        private static void WriteMap(BinaryWriter w, Dictionary<int, Vector3[]> map)
        {
            var some = map.Where(kv => NonZero(kv.Value)).ToList();
            w.Write(some.Count);
            foreach (var kv in some)
            {
                w.Write(kv.Key);
                var a = kv.Value;
                int n = a.Count(v => v.sqrMagnitude > 1e-14f);
                w.Write(n);
                for (int i = 0; i < a.Length; i++)
                {
                    if (a[i].sqrMagnitude <= 1e-14f) continue;
                    w.Write(i);
                    w.Write(a[i].x);
                    w.Write(a[i].y);
                    w.Write(a[i].z);
                }
            }
        }

        private static CharaShape Read(byte[] bytes)
        {
            using (var r = new BinaryReader(new MemoryStream(bytes)))
            {
                int version = r.ReadInt32();
                if (version > Version) throw new Exception("made by a newer Keyframe Studio");
                var cs = new CharaShape { Active = r.ReadInt32(), NextId = r.ReadInt32() };
                int nl = r.ReadInt32();
                for (int k = 0; k < nl; k++)
                {
                    var l = new Layer { Id = r.ReadInt32(), Name = r.ReadString(), Weight = r.ReadSingle(), Mute = r.ReadBoolean(), Solo = r.ReadBoolean() };
                    if (r.ReadBoolean())
                    {
                        l.Driver = new Driver { Joint = r.ReadString(), Axis = r.ReadInt32(), Sign = r.ReadSingle(), Rest = r.ReadSingle(), From = r.ReadSingle(), To = r.ReadSingle(), Smooth = r.ReadBoolean() };
                        if (version >= 2) { l.Driver.Kind = r.ReadString(); l.Driver.Slot = r.ReadInt32(); l.Driver.States = r.ReadInt32(); l.Driver.OutfitOnly = r.ReadInt32(); }
                    }
                    cs.Layers.Add(l);
                    cs.NextId = Math.Max(cs.NextId, l.Id + 1);
                }
                if (version >= 6)
                {
                    cs.MaskActive = r.ReadInt32();
                    cs.NextMask = r.ReadInt32();
                    int nmk = r.ReadInt32();
                    for (int k = 0; k < nmk; k++)
                    {
                        var m = new MaskLayer { Id = r.ReadInt32(), Name = r.ReadString() };
                        m.Color = new Color32(r.ReadByte(), r.ReadByte(), r.ReadByte(), 255);
                        m.Strength = r.ReadSingle();
                        m.On = r.ReadBoolean();
                        m.Shown = r.ReadBoolean();
                        cs.Masks.Add(m);
                        cs.NextMask = Math.Max(cs.NextMask, m.Id + 1);
                    }
                }
                int legacyWater = -1; // versions 7 and 8 had one wetness: it becomes a liquid called Water
                if (version >= 9)
                {
                    cs.WetActive = r.ReadInt32();
                    cs.NextWet = r.ReadInt32();
                    int nwl = r.ReadInt32();
                    for (int k = 0; k < nwl; k++)
                    {
                        var l = new WetLayer { Id = r.ReadInt32(), Name = r.ReadString() };
                        l.Color = new Color32(r.ReadByte(), r.ReadByte(), r.ReadByte(), 255);
                        l.Opacity = r.ReadSingle();
                        l.Gloss = r.ReadSingle();
                        l.Darken = r.ReadSingle();
                        l.Amount = r.ReadSingle();
                        l.Shown = r.ReadBoolean();
                        cs.WetLayers.Add(l);
                        cs.NextWet = Math.Max(cs.NextWet, l.Id + 1);
                    }
                    cs.DripRun = r.ReadSingle();
                    cs.DripFlow = r.ReadBoolean();
                    cs.DripLength = r.ReadSingle();
                    cs.DripWidth = r.ReadSingle();
                    cs.NextDrip = r.ReadInt32();
                    int nd = r.ReadInt32();
                    for (int k = 0; k < nd; k++)
                    {
                        var d = new Drip { Id = r.ReadInt32(), Layer = r.ReadInt32(), Key = r.ReadString(), Face = r.ReadInt32() };
                        d.Bary = new Vector3(r.ReadSingle(), r.ReadSingle(), r.ReadSingle());
                        d.Length = r.ReadSingle();
                        d.Width = r.ReadSingle();
                        d.Speed = r.ReadSingle();
                        d.Start = r.ReadSingle();
                        d.Seed = r.ReadInt32();
                        cs.Drips.Add(d);
                        cs.NextDrip = Math.Max(cs.NextDrip, d.Id + 1);
                    }
                }
                else if (version >= 7)
                {
                    var water = new WetLayer { Id = cs.NextWet++, Name = "Water", Amount = r.ReadSingle(), Gloss = r.ReadSingle(), Darken = r.ReadSingle() };
                    cs.WetLayers.Add(water);
                    cs.WetActive = legacyWater = water.Id;
                    if (version >= 8)
                    {
                        cs.DripRun = r.ReadSingle();
                        cs.NextDrip = r.ReadInt32();
                        int nd = r.ReadInt32();
                        for (int k = 0; k < nd; k++)
                        {
                            var d = new Drip { Id = r.ReadInt32(), Layer = water.Id, Key = r.ReadString(), Face = r.ReadInt32() };
                            d.Bary = new Vector3(r.ReadSingle(), r.ReadSingle(), r.ReadSingle());
                            d.Length = r.ReadSingle();
                            d.Width = r.ReadSingle();
                            d.Seed = r.ReadInt32();
                            cs.Drips.Add(d);
                            cs.NextDrip = Math.Max(cs.NextDrip, d.Id + 1);
                        }
                    }
                }
                int np = r.ReadInt32();
                for (int k = 0; k < np; k++)
                {
                    string key = r.ReadString();
                    var d = new PartData { Vertices = r.ReadInt32() };
                    ReadMap(r, d.Delta, d.Vertices);
                    ReadMap(r, d.Follow, d.Vertices);
                    if (version >= 3) { int nh = r.ReadInt32(); for (int h = 0; h < nh; h++) d.Hidden.Add(r.ReadInt32()); }
                    if (version >= 4) { d.Subdiv = r.ReadInt32(); d.SubSmooth = r.ReadBoolean(); }
                    if (version >= 6)
                    {
                        int nmk = r.ReadInt32();
                        for (int k3 = 0; k3 < nmk; k3++)
                        {
                            int mid = r.ReadInt32();
                            int nm = r.ReadInt32();
                            var mk = new float[d.Vertices];
                            for (int k2 = 0; k2 < nm; k2++) { int i = r.ReadInt32(); float v = r.ReadSingle(); if (i >= 0 && i < d.Vertices) mk[i] = v; }
                            if (cs.MaskLayerOf(mid) != null) d.Masks[mid] = mk;
                        }
                    }
                    else if (version == 5)
                    {
                        // one mask per part then: it becomes the first mask
                        int nm = r.ReadInt32();
                        if (nm > 0)
                        {
                            if (cs.Masks.Count == 0) { cs.Masks.Add(new MaskLayer { Id = cs.NextMask++, Name = "Mask 1" }); cs.MaskActive = cs.Masks[0].Id; }
                            var mk = d.Masks[cs.Masks[0].Id] = new float[d.Vertices];
                            for (int k2 = 0; k2 < nm; k2++) { int i = r.ReadInt32(); float v = r.ReadSingle(); if (i >= 0 && i < d.Vertices) mk[i] = v; }
                        }
                    }
                    if (version >= 9)
                    {
                        int nwl = r.ReadInt32();
                        for (int k3 = 0; k3 < nwl; k3++)
                        {
                            int lid = r.ReadInt32();
                            bool tex = version >= 10 && r.ReadByte() == 1;
                            bool keep = cs.WetLayers.Any(l => l.Id == lid);
                            if (tex)
                            {
                                int tw = r.ReadInt32(), th = r.ReadInt32();
                                int len = r.ReadInt32();
                                var packed = r.ReadBytes(len);
                                if (tw < 1 || th < 1 || tw > 8192 || th > 8192) throw new Exception("a wetness texture of an odd size");
                                if (keep) d.Wets[lid] = new WetMap(tw, th, Unpack(packed, tw * th));
                                continue;
                            }
                            int nw = r.ReadInt32();
                            var wt = new float[d.Vertices];
                            for (int k2 = 0; k2 < nw; k2++) { int i = r.ReadInt32(); float v = r.ReadSingle(); if (i >= 0 && i < d.Vertices) wt[i] = v; }
                            if (keep) d.WetsOld[lid] = wt;
                        }
                    }
                    else if (version >= 7)
                    {
                        int nw = r.ReadInt32();
                        var wt = new float[d.Vertices];
                        for (int k2 = 0; k2 < nw; k2++) { int i = r.ReadInt32(); float v = r.ReadSingle(); if (i >= 0 && i < d.Vertices) wt[i] = v; }
                        if (nw > 0 && legacyWater >= 0) d.WetsOld[legacyWater] = wt;
                    }
                    cs.Data[key] = d;
                }
                return cs;
            }
        }

        private static void ReadMap(BinaryReader r, Dictionary<int, Vector3[]> map, int vertices)
        {
            int nl = r.ReadInt32();
            for (int k = 0; k < nl; k++)
            {
                int layer = r.ReadInt32();
                int n = r.ReadInt32();
                var a = new Vector3[vertices];
                for (int j = 0; j < n; j++)
                {
                    int i = r.ReadInt32();
                    var v = new Vector3(r.ReadSingle(), r.ReadSingle(), r.ReadSingle());
                    if (i >= 0 && i < vertices) a[i] = v;
                }
                map[layer] = a;
            }
        }
    
        // ------------------------------------------------------------------ preset files

        private static string PresetFolder => System.IO.Path.GetFullPath(System.IO.Path.Combine(UserData.Path, "StudioEX/sculpt-presets"));
        private static readonly byte[] PresetMagic = System.Text.Encoding.ASCII.GetBytes("KFSCULPT");

        /// <summary>→ [{path, name, time, layers}]: the saved sculpt presets, newest first.</summary>
        private static object PresetList()
        {
            if (!Directory.Exists(PresetFolder)) return new List<object>();
            return new DirectoryInfo(PresetFolder).GetFiles("*.kfsculpt").OrderByDescending(f => f.LastWriteTimeUtc).Select(f =>
            {
                var o = new Dictionary<string, object> { { "path", f.FullName }, { "name", System.IO.Path.GetFileNameWithoutExtension(f.Name) }, { "time", (f.LastWriteTimeUtc - new DateTime(1970, 1, 1)).TotalMilliseconds } };
                try { o["layers"] = ReadPreset(f.FullName).Layers.Select(l => (object)l.Name).ToList(); } catch { o["layers"] = new List<object>(); }
                return (object)o;
            }).ToList();
        }

        /// <summary>{id, name} → {path}: everything sculpted on this character or item (its layers, every part) as a preset file.</summary>
        private static object PresetSave(Dictionary<string, object> a)
        {
            var owner = ChaOf(a);
            var cs = ShapeOf(owner, false);
            if (cs == null || !cs.Data.Values.Any(d => d.Any())) throw new BridgeException("Nothing sculpted to save");
            string name = (a.GetString("name") ?? "").Trim();
            if (name.Length == 0) throw new BridgeException("Name the preset");
            var bad = System.IO.Path.GetInvalidFileNameChars();
            string file = new string(name.Select(ch => Array.IndexOf(bad, ch) >= 0 ? '_' : ch).ToArray()).Trim('.', ' ');
            if (file.Length == 0) throw new BridgeException("That name can't be a file name");
            Directory.CreateDirectory(PresetFolder);
            string path = System.IO.Path.Combine(PresetFolder, file + ".kfsculpt");
            // clothes and accessories filed under "this outfit": a preset is put on whatever outfit is worn when it's used
            string prefix = owner is ChaControl cha ? "outfit" + cha.fileStatus.coordinateType + ":" : null;
            var copy = cs.CloneState();
            foreach (var k in copy.Data.Keys.ToList())
            {
                if (!k.StartsWith("outfit", StringComparison.Ordinal)) continue;
                var d = copy.Data[k];
                copy.Data.Remove(k);
                if (prefix != null && k.StartsWith(prefix, StringComparison.Ordinal)) copy.Data["outfit:" + k.Substring(prefix.Length)] = d;
            }
            using (var f = File.Create(path))
            {
                f.Write(PresetMagic, 0, PresetMagic.Length);
                var bytes = Write(copy, null);
                f.Write(bytes, 0, bytes.Length);
            }
            return new Dictionary<string, object> { { "path", path } };
        }

        private static CharaShape ReadPreset(string path)
        {
            var all = File.ReadAllBytes(path);
            if (all.Length < PresetMagic.Length || !PresetMagic.SequenceEqual(all.Take(PresetMagic.Length))) throw new BridgeException("That isn't a sculpt preset");
            return Read(all.Skip(PresetMagic.Length).ToArray());
        }

        /// <summary>
        /// {ids, path, keep?} → {applied, parts}: the preset put on each character or item — its layers in place of theirs,
        /// or (keep) alongside, matched by name. Parts whose mesh differs (another body, other clothes) are left out. One undo step.
        /// </summary>
        private static object PresetLoad(Dictionary<string, object> a)
        {
            string path = a.GetString("path");
            if (!Net.SafePaths.IsLocal(path) || !File.Exists(path)) throw new BridgeException("Preset not found");
            var preset = ReadPreset(path);
            var owners = a.GetList("ids").Select(o => OwnerOf(Convert.ToInt32(o))).Where(o => o != null).Distinct().ToList();
            if (owners.Count == 0) throw new BridgeException("Select the characters or items to put it on");
            bool keep = a.GetBool("keep");
            int applied = 0, parts = 0;
            UndoStack.BeginGroup();
            try
            {
                foreach (var owner in owners)
                {
                    var before = ShapeOf(owner, true).CloneState();
                    var cs = keep ? before.CloneState() : new CharaShape { NextId = 1 };
                    var ids = new Dictionary<int, int>();
                    foreach (var l in preset.Layers)
                    {
                        var mine = keep ? cs.Layers.FirstOrDefault(x => x.Name == l.Name) : null;
                        if (mine == null) { mine = l.Clone(); mine.Id = cs.NextId++; cs.Layers.Add(mine); }
                        ids[l.Id] = mine.Id;
                    }
                    cs.Active = cs.Layers.LastOrDefault()?.Id ?? -1;
                    string prefix = owner is ChaControl cha ? "outfit" + cha.fileStatus.coordinateType + ":" : "";
                    // which of its meshes are there, and how many points each has
                    var here = new Dictionary<string, Mesh>();
                    foreach (var r in Renderers(owner))
                    {
                        string kind = Kind(owner, r.transform);
                        if (!Sculptable(r, kind)) continue;
                        // the game's own mesh (ours may be on it)
                        var m = Parts.TryGetValue(r, out var had) && MeshOf(r) == had.Copy ? had.Game ?? had.Original : MeshOf(r);
                        if (m != null) here[KeyOf(owner, r, kind)] = m;
                    }
                    foreach (var kv in preset.Data)
                    {
                        string key = kv.Key.StartsWith("outfit:", StringComparison.Ordinal) ? prefix + kv.Key.Substring(7) : kv.Key;
                        if (!here.TryGetValue(key, out var gm)) continue;
                        int n;
                        try { n = kv.Value.Subdiv > 0 ? SubdividedOf(gm, kv.Value.Subdiv, kv.Value.SubSmooth).Levels[kv.Value.Subdiv].vertexCount : gm.vertexCount; }
                        catch { continue; }
                        if (n != kv.Value.Vertices) continue;
                        if (!cs.Data.TryGetValue(key, out var pd) || pd.Vertices != n) cs.Data[key] = pd = new PartData { Vertices = n };
                        foreach (var x in kv.Value.Delta) if (ids.TryGetValue(x.Key, out int id)) pd.Delta[id] = (Vector3[])x.Value.Clone();
                        foreach (var x in kv.Value.Follow) if (ids.TryGetValue(x.Key, out int id)) pd.Follow[id] = (Vector3[])x.Value.Clone();
                        foreach (int h in kv.Value.Hidden) pd.Hidden.Add(h);
                        pd.Subdiv = kv.Value.Subdiv;
                        pd.SubSmooth = kv.Value.SubSmooth;
                        pd.NormalD.Clear();
                        parts++;
                    }
                    Push(owner, before, "Put on a sculpt preset");
                    Put(owner, cs);
                    applied++;
                }
            }
            finally { UndoStack.EndGroup("Put on a sculpt preset"); }
            return new Dictionary<string, object> { { "applied", applied }, { "parts", parts } };
        }

        private static object PresetDelete(Dictionary<string, object> a)
        {
            string path = a.GetString("path");
            if (!Net.SafePaths.IsInside(path, PresetFolder) || !File.Exists(path)) throw new BridgeException("Preset not found");
            File.Delete(path);
            return true;
        }
    }
}
