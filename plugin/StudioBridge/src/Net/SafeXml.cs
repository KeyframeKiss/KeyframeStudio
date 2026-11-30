using System.Xml;

namespace StudioEX.Bridge.Net
{
    /// <summary>
    /// Loads XML files that other people may have made (shared motion clips) without DTDs or external entities: on
    /// .NET 3.5 a plain XmlDocument.Load follows them, so a file could read local files, reach a \\server share or
    /// expand into gigabytes.
    /// </summary>
    internal static class SafeXml
    {
        public static XmlDocument Load(string path)
        {
            var settings = new XmlReaderSettings { ProhibitDtd = true, XmlResolver = null };
            var doc = new XmlDocument { XmlResolver = null };
            using (var reader = XmlReader.Create(path, settings)) doc.Load(reader);
            return doc;
        }
    }
}
