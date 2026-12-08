// npm run check:mods — before a release: which mods have releases newer than the ones last tested (tools/tested-mods.json).
// After testing them, put their tags in that file, and their versions in Compat.cs.
import fs from 'node:fs';

const tested = JSON.parse(fs.readFileSync(new URL('./tested-mods.json', import.meta.url), 'utf8'));
let newer = 0;
for (const [repo, { tag, mods }] of Object.entries(tested)) {
  const r = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=30`, { headers: { 'User-Agent': 'check-mods' } });
  if (!r.ok) {
    console.log(`?  ${repo}: GitHub answered ${r.status}`);
    newer++;
    continue;
  }
  const list = (await r.json()).filter((x) => !x.prerelease && !x.draft);
  const at = list.findIndex((x) => x.tag_name === tag);
  const since = at < 0 ? list : list.slice(0, at);
  if (since.length) newer++;
  console.log(`${since.length ? '!' : '✔'}  ${mods}: ${since.length ? `test ${since[0].tag_name} (${since[0].published_at.slice(0, 10)}), last tested ${tag}\n   ${since[0].html_url}` : tag}`);
}
console.log(newer ? `\n${newer} to look at` : '\nAll tested');
process.exit(newer ? 1 : 0);
