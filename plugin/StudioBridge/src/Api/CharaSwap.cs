using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Xml;
using HarmonyLib;
using Studio;
using StudioEX.Bridge.Net;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Swaps a character for another card and keeps what the scene put on it: keys, KKPE edits, attachments and, with the
    /// same hair, hair joints. Studio and the mods rebuild the character over several frames, so those go back once that's
    /// done; "cards.swapped" then says what had no place on the new character. One undo step.
    /// </summary>
    internal static class CharaSwap
    {
        private const int SettleFrames = 12; // KKPE reads a card's own edits up to 5 frames later
        private static string Folder => Path.GetFullPath(Path.Combine(UserData.Path, "StudioEX/swap-undo"));
        private static OCIChar _settling;
        private static int _since;

        /// <summary>A character put back by undo: its sculpting is its card's, nothing of the one it replaces.</summary>
        internal static ChaControl Exact { get; private set; }

        internal static void RequireSettled()
        {
            if (_settling != null && Time.frameCount - _since < SettleFrames * 10) throw new BridgeException("The character is still being swapped");
        }

        private sealed class Kept
        {
            public string Card, FileName;
            public XmlElement Kkpe;
            public Attachments.Kept Links;
            public object Tracks, Face;
            public int[] Hair;
            public Dictionary<int, Vector3> HairJoints;
        }

        internal static void Run(OCIChar c, string path, bool keepHeight)
        {
            RequireSettled();
            var before = Keep(c);
            float? height = keepHeight ? c.charInfo.fileBody.shapeValueBody[0] : (float?)null;
            Change(c, path, before, height, false);
            UndoStack.PushStep(new SwapUndo(c, before));
        }

        private sealed class SwapUndo : IUndoEntry
        {
            private readonly OCIChar _c;
            private readonly Kept _kept;
            public SwapUndo(OCIChar c, Kept kept) { _c = c; _kept = kept; }
            public string Label => "Swap character";
            public bool Absorbs(IUndoEntry newer) => false;
            public IUndoEntry Restore()
            {
                if (!Alive(_c) || !File.Exists(_kept.Card)) throw new BridgeException("The character is gone");
                var now = Keep(_c);
                Change(_c, _kept.Card, _kept, null, true);
                return new SwapUndo(_c, now);
            }
        }

        private static bool Alive(OCIChar c) => c?.charInfo != null && Singleton<Studio.Studio>.Instance.dicObjectCtrl.ContainsValue(c);

        private static Kept Keep(OCIChar c)
        {
            var links = Try("attachments", () => Compat.On("attachments") ? Attachments.Keep(c.guideObject.transformTarget) : null);
            return new Kept
            {
                Card = SaveCard(c),
                FileName = c.charInfo.chaFile.charaFileName,
                Kkpe = Try("KKPE", () => KkpeXml(c)),
                Face = Try("face", () => Compat.On("faceParts") ? FaceApi.KeepEdits(c) : null),
                Links = links,
                Tracks = Try("tracks", () => TimelineApi.Available ? KeepTracks(c, links?.Touching ?? new List<object>()) : null),
                Hair = HairIds(c),
                HairJoints = c.listBones.Where(b => b.boneGroup == OIBoneInfo.BoneGroup.Hair && b.guideObject != null)
                    .GroupBy(b => b.boneID).ToDictionary(g => g.Key, g => g.First().guideObject.changeAmount.rot),
            };
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static object KeepTracks(OCIChar c, List<object> links) => TimelineImpl.KeepTracks(c, links);
        [MethodImpl(MethodImplOptions.NoInlining)]
        private static List<string> PutTracks(OCIChar c, object kept) => TimelineImpl.PutTracks(c, kept);

        private static int[] HairIds(OCIChar c) => c.charInfo.chaFile.custom.hair.parts.Select(p => p.id).ToArray();

        private static T Try<T>(string what, Func<T> get) where T : class
        {
            try { return get(); }
            catch (Exception e)
            {
                StudioBridgePlugin.Logger.LogWarning("Character swap, " + what + ": " + ((e as TargetInvocationException)?.InnerException ?? e));
                return null;
            }
        }

        /// <summary>The character as it is now, as a card (the way a scene saves it).</summary>
        private static string SaveCard(OCIChar c)
        {
            Directory.CreateDirectory(Folder);
            foreach (var old in new DirectoryInfo(Folder).GetFiles("*.png").OrderByDescending(f => f.LastWriteTimeUtc).Skip(40)) { try { old.Delete(); } catch { } }
            string path = Path.Combine(Folder, Guid.NewGuid().ToString("N") + ".png");
            var file = c.charInfo.chaFile;
            var pic = file.pngData;
            try
            {
                if (pic == null || pic.Length == 0) file.pngData = Texture2D.whiteTexture.EncodeToPNG();
                HoldNames();
                _saving = true;
                using (var st = new FileStream(path, FileMode.Create, FileAccess.Write)) file.SaveCharaFile(st, true);
            }
            finally { file.pngData = pic; _saving = false; }
            return path;
        }

        // Translation Helper translates a character's name again after any save, a little later: by then it's another
        // character, which would get the old one's name. Not for this save; the swapped-in card's own name is translated as always.
        private static bool _saving, _held;
        private static bool NotSaving() => !_saving;

        private static void HoldNames()
        {
            if (_held) return;
            _held = true;
            Try("names", () =>
            {
                var type = AccessTools.TypeByName("TranslationHelperPlugin.Chara.Controller");
                var done = type == null ? null : AccessTools.Method(type, "OnCardSaveComplete");
                if (done != null) new Harmony("keyframestudio.swap").Patch(done, new HarmonyMethod(typeof(CharaSwap), nameof(NotSaving)));
                return "";
            });
        }

        private static void Change(OCIChar c, string path, Kept kept, float? height, bool exact)
        {
            bool rebase = TimelineApi.Pending() == 0;
            _settling = c;
            _since = Time.frameCount;
            Exact = exact ? c.charInfo : null;
            try
            {
                c.ChangeChara(path);
                // KK_FKIK only clears its "swapping" mark for a character with FK and IK both on; left set, it later turns
                // body FK off on whichever character next switches FK + IK (see ViewportGizmos.ClearStaleFkikSwap)
                if (!(c.oiCharInfo.enableFK && c.oiCharInfo.enableIK)) ViewportGizmos.ClearStaleFkikSwap();
                if (exact) AccessTools.Property(typeof(ChaFile), "charaFileName").GetSetMethod(true).Invoke(c.charInfo.chaFile, new object[] { kept.FileName });
                if (height != null) SetHeight(c, height.Value);
                StudioBridgePlugin.Instance.StartCoroutine(Settle(c, kept, rebase, exact));
            }
            catch { _settling = null; Exact = null; throw; }
        }

        private static void SetHeight(OCIChar c, float h)
        {
            c.charInfo.SetShapeBodyValue(0, h);
            c.charInfo.UpdateShapeBodyValueFromCustomInfo();
            c.optionItemCtrl.height = h;
            c.charInfo.setAnimatorParamFloat("height", h);
        }

        private static IEnumerator Settle(OCIChar c, Kept kept, bool rebase, bool exact)
        {
            for (int i = 0; i < SettleFrames; i++)
            {
                if (rebase) EventPump.RequestRebase(); // the swap itself is no pose change to key
                yield return null;
            }
            var lost = new List<object>();
            try
            {
                if (!Alive(c)) yield break;
                Action<string, IEnumerable<string>> add = (kind, names) =>
                {
                    foreach (var n in names ?? new string[0]) lost.Add(new Dictionary<string, object> { { "kind", kind }, { "name", n } });
                };
                Try("joints", () => { Joints(c); return ""; });
                if (kept.Kkpe != null) add("bone", Try("KKPE", () => PutKkpe(c, kept.Kkpe)));
                if (!exact && kept.Kkpe != null && kept.Face != null) Try("face", () => { FaceApi.OntoFace(c, kept.Face); return ""; });
                if (kept.HairJoints.Count > 0 && kept.Hair.SequenceEqual(HairIds(c)))
                    foreach (var b in c.listBones.Where(b => b.boneGroup == OIBoneInfo.BoneGroup.Hair && b.guideObject != null))
                        if (kept.HairJoints.TryGetValue(b.boneID, out var rot)) b.guideObject.changeAmount.rot = rot;
                // attachments before tracks: an attachment's own track looks for it
                if (kept.Links != null) add("attachment", Try("attachments", () => Attachments.Put(kept.Links)));
                if (kept.Tracks != null) add("track", Try("tracks", () => PutTracks(c, kept.Tracks)));
                if (rebase) EventPump.RequestRebase();
            }
            finally
            {
                _settling = null;
                Exact = null;
            }
            StudioBridgePlugin.Instance?.Broadcast("cards.swapped", new Dictionary<string, object>
            {
                { "id", c.objectInfo.dicKey }, { "name", c.charInfo.chaFile.parameter.fullname }, { "undo", exact }, { "lost", lost },
            });
        }

        /// <summary>
        /// Studio makes the hair's joints again after a swap, not those mods add on other parts it rebuilds: the rest is
        /// made here the way a loaded character gets them, each with the turn it had.
        /// </summary>
        private static void Joints(OCIChar c)
        {
            var all = Singleton<Info>.Instance.dicBoneInfo;
            var dead = c.listBones.Where(b => b.guideObject == null || b.guideObject.transformTarget == null).ToList();
            foreach (var b in dead)
            {
                if (b.guideObject != null) Singleton<GuideObjectManager>.Instance.Delete(b.guideObject);
                c.listBones.Remove(b);
            }
            var have = new HashSet<int>(c.listBones.Select(b => b.boneID));
            var missing = c.oiCharInfo.bones.Where(b => b.Value.group != OIBoneInfo.BoneGroup.Hair && !have.Contains(b.Key) && all.ContainsKey(b.Key)).ToDictionary(b => b.Key, b => all[b.Key]);
            int before = c.listBones.Count;
            if (missing.Count > 0) AddObjectAssist.InitBone(c, c.fkCtrl.transform, missing);
            if (dead.Count == 0 && c.listBones.Count == before) return;
            c.fkCtrl.InitBones(c.oiCharInfo, c.charReference);
            var on = c.oiCharInfo.activeFK;
            for (int i = 0; i < FKCtrl.parts.Length; i++)
            {
                bool use = c.oiCharInfo.enableFK && on[i];
                c.fkCtrl.SetEnable(FKCtrl.parts[i], use);
                foreach (var b in c.listBones.Skip(before).Where(b => (b.boneGroup & FKCtrl.parts[i]) != 0)) b.active = use;
            }
            if (c.oiCharInfo.enableFK && c.oiCharInfo.enableIK) ViewportGizmos.KeepFkAndIk(c, (bool[])on.Clone());
        }

        // ---- KKPE: everything it keeps on a character, as it saves it in a scene

        private static Component Kkpe(OCIChar c)
        {
            var type = AccessTools.TypeByName("HSPE.PoseController");
            return type == null ? null : c.guideObject.transformTarget.GetComponent(type);
        }

        private static XmlElement KkpeXml(OCIChar c)
        {
            var pc = Kkpe(c);
            if (pc == null) return null;
            var sw = new StringWriter();
            using (var w = new XmlTextWriter(sw))
            {
                w.WriteStartElement("characterInfo");
                AccessTools.Method(pc.GetType(), "SaveXml").Invoke(pc, new object[] { w });
                w.WriteEndElement();
            }
            var doc = new XmlDocument();
            doc.LoadXml(sw.ToString());
            return doc.DocumentElement.HasChildNodes ? doc.DocumentElement : null; // nothing edited: the new card's own edits stay
        }

        private static List<string> Bones(XmlElement kkpe) =>
            kkpe == null ? new List<string>() : kkpe.SelectNodes("advancedObjects/object").OfType<XmlElement>().Select(e => e.GetAttribute("name")).ToList();

        /// <summary>→ the edited bones the character doesn't have.</summary>
        private static List<string> PutKkpe(OCIChar c, XmlElement xml)
        {
            var pc = Kkpe(c);
            if (pc == null) return null;
            // KKPE resets its edited bones before loading, and trips over the ones that went with the old character
            var editor = AccessTools.Field(pc.GetType(), "_bonesEditor")?.GetValue(pc);
            if (editor != null && AccessTools.Field(editor.GetType(), "_dirtyBones")?.GetValue(editor) is IDictionary dirty)
                foreach (var key in dirty.Keys.Cast<object>().Where(k => k is UnityEngine.Object o && o == null).ToList()) dirty.Remove(key);
            AccessTools.Method(pc.GetType(), "LoadXml").Invoke(pc, new object[] { xml });
            return Bones(xml).Where(b => pc.transform.Find(b) == null).Select(b => b.Substring(b.LastIndexOf('/') + 1)).ToList();
        }
    }
}
