using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Lets go of what other mods keep for characters and objects that are gone. Some never let go, so every character
    /// Studio ever loaded stayed in memory with its meshes: about 30 MB more each time a scene was opened.
    /// - Handlers on KKAPI's static events whose object is destroyed (KK_PregnancyPlus 6.3.3, the last Koikatsu build,
    ///   adds one to GameAPI.StartH and EndH for each character and never takes it off).
    /// - Entries in mods' static dictionaries keyed by a destroyed object (KK_ClothesToAccessories' LastTopState).
    /// Neither can be used for anything once the object is destroyed. Runs after each scene load.
    /// </summary>
    internal static class StaleHandlers
    {
        private static List<FieldInfo> _events, _maps;

        private static Type[] TypesOf(Assembly asm)
        {
            try { return asm.GetTypes(); }
            catch (ReflectionTypeLoadException e) { return e.Types.Where(t => t != null).ToArray(); }
            catch { return new Type[0]; }
        }

        private static bool FromPlugins(Assembly a)
        {
            try { return a.Location.IndexOf(@"\BepInEx\plugins\", StringComparison.OrdinalIgnoreCase) >= 0; }
            catch { return false; }
        }

        /// <summary>The static event fields in KKAPI, and the static dictionaries keyed by Unity objects in every mod (found once).</summary>
        private static void Find()
        {
            if (_events != null) return;
            _events = new List<FieldInfo>();
            _maps = new List<FieldInfo>();
            foreach (var asm in AppDomain.CurrentDomain.GetAssemblies().Where(FromPlugins))
            {
                bool kkapi = asm.GetName().Name == "KKAPI";
                foreach (var t in TypesOf(asm))
                {
                    if (t.ContainsGenericParameters) continue;
                    FieldInfo[] fields;
                    try { fields = t.GetFields(BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly); }
                    catch { continue; }
                    foreach (var f in fields)
                    {
                        if (f.IsLiteral) continue;
                        var ft = f.FieldType;
                        if (kkapi && typeof(MulticastDelegate).IsAssignableFrom(ft) && t.GetEvent(f.Name, BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic) != null)
                            _events.Add(f);
                        else if (ft.IsGenericType && ft.GetGenericTypeDefinition() == typeof(Dictionary<,>) && typeof(UnityEngine.Object).IsAssignableFrom(ft.GetGenericArguments()[0]))
                            _maps.Add(f);
                    }
                }
            }
        }

        private static bool Gone(object o) => o is UnityEngine.Object u && u == null;

        /// <summary>A handler whose object (or the object its lambda belongs to) has been destroyed.</summary>
        private static bool Stale(Delegate d)
        {
            var target = d.Target;
            if (target == null) return false;
            if (target is UnityEngine.Object) return Gone(target);
            // a lambda that captured more than "this": the object it belongs to
            var owner = target.GetType().GetField("<>4__this", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
            return owner != null && Gone(owner.GetValue(target));
        }

        public static void Sweep()
        {
            Find();
            int handlers = 0, entries = 0;
            var from = new HashSet<string>();
            foreach (var f in _events)
            {
                if (!(f.GetValue(null) is Delegate all)) continue;
                var list = all.GetInvocationList();
                var stale = list.Where(Stale).ToList();
                if (stale.Count == 0) continue;
                f.SetValue(null, Delegate.Combine(list.Except(stale).ToArray()));
                handlers += stale.Count;
                foreach (var s in stale) from.Add(s.Method.DeclaringType?.Assembly.GetName().Name ?? "?");
            }
            foreach (var f in _maps)
            {
                if (!(f.GetValue(null) is IDictionary map) || map.Count == 0) continue;
                var gone = map.Keys.Cast<object>().Where(Gone).ToList();
                if (gone.Count == 0) continue;
                foreach (var k in gone) map.Remove(k);
                entries += gone.Count;
                from.Add(f.DeclaringType.Assembly.GetName().Name);
            }
            if (handlers + entries > 0)
                StudioBridgePlugin.Logger.LogInfo("Let go of " + handlers + " event handler(s) and " + entries + " entries kept for deleted characters and objects (" + string.Join(", ", from.ToArray()) + ")");
        }
    }
}
