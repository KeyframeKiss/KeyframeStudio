using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.CompilerServices;
using BepInEx.Configuration;
using StudioEX.Bridge.Net;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Crash recovery: while the scene has unsaved changes, it's backed up to UserData/StudioEX/recovery every few
    /// minutes (Studio's own scene save, written there instead, so mods' save hooks run). A marker file says whether
    /// Studio is open; when Studio starts and finds the marker of a session that never closed, with a backup newer than
    /// that session's last save, the app offers to open it.
    /// </summary>
    internal sealed class RecoveryApi : MonoBehaviour
    {
        public static RecoveryApi Instance;
        internal static ConfigEntry<int> Minutes;
        /// <summary>While a backup is written: Studio's scene save goes to this file instead (see Hooks).</summary>
        internal static string Redirect;
        private const int Kept = 5;

        private static string Folder => Path.GetFullPath(Path.Combine(UserData.Path, "StudioEX/recovery"));
        private static string Marker => Path.Combine(Folder, "session.json");

        /// <summary>When the scene first changed since it was last saved or backed up (−1: nothing to back up).</summary>
        private static float _dirtySince = -1f;
        private float _nextCheck;
        /// <summary>What the last session left behind: {path, time, scene, scenePath}, or null.</summary>
        private Dictionary<string, object> _offer;
        private Dictionary<string, object> _marker = new Dictionary<string, object>();

        /// <summary>Something in the scene changed (an edit, a key, an object added…).</summary>
        public static void Touch()
        {
            if (_dirtySince < 0f) _dirtySince = Time.unscaledTime;
        }

        private void Awake()
        {
            Instance = this;
            try
            {
                Directory.CreateDirectory(Folder);
                var last = File.Exists(Marker) ? Json.Parse(File.ReadAllText(Marker)) as Dictionary<string, object> : null;
                string backup = last?.GetString("backup");
                // only a backup of ours (the marker is a file anyone can edit)
                if (last != null && last.GetBool("open") && SafePaths.IsInside(backup, Folder) && File.Exists(backup))
                    _offer = new Dictionary<string, object>
                    {
                        { "path", backup },
                        { "time", (File.GetLastWriteTimeUtc(backup) - new DateTime(1970, 1, 1)).TotalMilliseconds },
                        { "scene", last.GetString("scene") },
                        { "scenePath", SafePaths.IsInside(last.GetString("scenePath"), SceneApi.SceneFolder) ? last.GetString("scenePath") : null },
                    };
            }
            catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Crash recovery: " + e.Message); }
            // the offer stays on record until it's answered (another crash first: still offered)
            _marker = new Dictionary<string, object> { { "open", true }, { "backup", _offer?.GetString("path") }, { "scene", _offer?.GetString("scene") }, { "scenePath", _offer?.GetString("scenePath") } };
            WriteMarker();
        }

        public static void Register(CommandRouter r)
        {
            r.Add("recovery.state", a => Instance.State());
            r.Add("recovery.dismiss", a => { Instance.Forget(); return true; });
            // {path, scenePath}: a backup from the recovery folder instead (tests reopen the scene they replaced)
            r.Add("recovery.open", a => a.Has("path") ? Instance.OpenFile(a.GetString("path"), a.GetString("scenePath")) : Instance.Open());
            // tests: back up now (as if the minutes had passed), whatever changed
            r.Add("recovery.backupNow", a => Instance.Backup());
        }

        private object State() => new Dictionary<string, object>
        {
            { "offer", _offer },
            { "minutes", Minutes?.Value ?? 10 },
            { "last", _marker.GetString("backup") is string b && b != _offer?.GetString("path") ? b : null }, // this session's (not the offer kept on record)
            { "dirty", _dirtySince >= 0f },
            { "folder", Folder },
        };

        /// <summary>Open the backup the last session left; it takes the place of the scene it came from (so Save goes there).</summary>
        private object Open()
        {
            var o = _offer ?? throw new BridgeException("There's no backup to open");
            string path = o.GetString("path");
            if (!File.Exists(path)) { Forget(); throw new BridgeException("The backup is gone"); }
            Forget();
            StartCoroutine(LoadBackup(path, o.GetString("scenePath")));
            return true;
        }

        /// <summary>A backup from the recovery folder, saving over <paramref name="scenePath"/> (a scene in Studio's
        /// scene folder) when given.</summary>
        private object OpenFile(string path, string scenePath)
        {
            if (!SafePaths.IsInside(path, Folder) || !path.EndsWith(".png", StringComparison.OrdinalIgnoreCase) || !File.Exists(path))
                throw new BridgeException("Not a backup in the recovery folder");
            if (!string.IsNullOrEmpty(scenePath) && !(SafePaths.IsInside(scenePath, SceneApi.SceneFolder) && File.Exists(scenePath)))
                throw new BridgeException("Not a scene in Studio's scene folder");
            StartCoroutine(LoadBackup(path, scenePath));
            return true;
        }

        /// <summary>The offer answered: not offered again (unless this session leaves a backup of its own).</summary>
        private void Forget()
        {
            if (_offer != null && _marker.GetString("backup") == _offer.GetString("path")) _marker["backup"] = null;
            _offer = null;
            WriteMarker();
        }

        private IEnumerator LoadBackup(string path, string scenePath)
        {
            yield return StartCoroutine(SceneApi.LoadAndTidy(path));
            // the recovered scene saves over the scene it was backed up from, as that scene would have
            if (!string.IsNullOrEmpty(scenePath) && File.Exists(scenePath))
            {
                SceneApi.CurrentPath = scenePath;
                SceneApi.CurrentFile = Path.GetFileName(scenePath);
                StudioBridgePlugin.Instance?.Broadcast("scene.file", SceneApi.CurrentFile);
            }
            Touch(); // not saved yet
        }

        /// <summary>The scene was saved by the user: nothing of this session's needs recovering.</summary>
        public static void Saved()
        {
            _dirtySince = -1f;
            if (Instance == null) return;
            Instance.KeepOffer();
            Instance.WriteMarker();
        }

        /// <summary>A new or another scene (Studio's own first one too): the old one's backup no longer applies.</summary>
        public static void SceneReset()
        {
            _dirtySince = -1f;
            if (Instance == null || Redirect != null) return;
            Instance.KeepOffer();
            Instance.WriteMarker();
        }

        /// <summary>
        /// This session's backup off the marker — but a last session's backup not yet answered stays on it, so it's
        /// offered again if this one crashes too.
        /// </summary>
        private void KeepOffer()
        {
            _marker["backup"] = _offer?.GetString("path");
            _marker["scene"] = _offer?.GetString("scene");
            _marker["scenePath"] = _offer?.GetString("scenePath");
        }

        private void Update()
        {
            // a click or key in Studio's own window
            if (Input.anyKeyDown) Touch();
            if (Time.unscaledTime < _nextCheck) return;
            _nextCheck = Time.unscaledTime + 10f;
            int minutes = Minutes?.Value ?? 10;
            if (minutes <= 0 || _dirtySince < 0f || Time.unscaledTime - _dirtySince < minutes * 60f) return;
            // not in the middle of something: try again shortly
            if (Busy()) return;
            try { Backup(); }
            catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Crash recovery backup: " + e.Message); _dirtySince = Time.unscaledTime; }
        }

        private static bool Busy() =>
            Input.GetMouseButton(0) || Input.GetMouseButton(1) || Input.GetMouseButton(2) || TimelineApi.Playing() || RenderApi.Busy() ||
            ViewportTools.Busy || PoseThumbs.Running || PoseApi.Previewing || ShotApi.Rendering || Loading();

        /// <summary>A scene being loaded or imported (half there: not one to back up).</summary>
        private static bool Loading()
        {
            try { return KkapiLoading(); }
            catch { return false; } // KKAPI without these: no guard
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static bool KkapiLoading() => KKAPI.Studio.SaveLoad.StudioSaveLoadApi.LoadInProgress || KKAPI.Studio.SaveLoad.StudioSaveLoadApi.ImportInProgress;

        /// <summary>The scene now, to a new file in the recovery folder (the newest few kept). → its path</summary>
        private object Backup()
        {
            var studio = SceneApi.Studio;
            if (studio.dicObjectCtrl.Count == 0) { _dirtySince = -1f; return null; }
            Directory.CreateDirectory(Folder);
            string path = Path.Combine(Folder, DateTime.Now.ToString("yyyy-MM-dd_HH-mm-ss") + ".png");
            Redirect = path;
            try { studio.SaveScene(); }
            finally { Redirect = null; }
            if (!File.Exists(path)) throw new BridgeException("The backup couldn't be written");
            foreach (var old in new DirectoryInfo(Folder).GetFiles("*.png").OrderByDescending(f => f.LastWriteTimeUtc).Skip(Kept))
            {
                try { old.Delete(); }
                catch { /* in use: next time */ }
            }
            _dirtySince = -1f;
            _marker["backup"] = path;
            _marker["scene"] = SceneApi.CurrentFile;
            _marker["scenePath"] = SceneApi.CurrentPath;
            WriteMarker();
            StudioBridgePlugin.Instance?.Broadcast("recovery.saved", path);
            return path;
        }

        private void WriteMarker()
        {
            try
            {
                Directory.CreateDirectory(Folder);
                File.WriteAllText(Marker, Json.Serialize(_marker));
            }
            catch (Exception e) { StudioBridgePlugin.Logger.LogDebug("recovery marker: " + e.Message); }
        }

        /// <summary>Studio closing normally: no recovery needed next time.</summary>
        private void OnApplicationQuit()
        {
            _marker["open"] = false;
            WriteMarker();
        }
    }
}
