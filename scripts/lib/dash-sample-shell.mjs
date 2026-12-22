// The built dash shell carrying the small sample workbook the browser rigs were
// written against: a Pipeline dataset of eight rows and a Scratch spreadsheet.
//
// The starter a new file opens with is a showcase and changes with the product
// (scripts/test-dash-starter*.{ts,mjs} hold it). A rig about Goal Seek or number
// formats needs known cells instead, so it opens this and not the starter.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const DASH_SAMPLE = {"format":"bento/dash","version":1,"policy":"bento-dash-1","docId":"doc-bf33408c","title":"Untitled workbook","sheets":[{"id":"sheet-pipeline","name":"Pipeline","kind":"table","rids":[[1,8]],"columns":[{"id":"region","name":"Region","type":"text","role":"label","w":120},{"id":"owner","name":"Owner","type":"text","w":110},{"id":"stage","name":"Stage","type":"text","w":110,"validate":{"kind":"list","list":["Won","Open","Lost"],"on":"warn"}},{"id":"value","name":"Value","type":"money","unit":"GBP","format":"£#,##0","w":120},{"id":"closed","name":"Closed","type":"date","parsed":"iso","w":120},{"id":"prob","name":"Probability","type":"percent","format":"0%","w":110},{"id":"weighted","name":"Weighted","type":"money","unit":"GBP","format":"£#,##0","w":120,"formula":"value * prob"}],"data":{"region":{"enc":"dict","dict":["North","South","East"],"idx":[0,1,0,2,1,0,2,1]},"owner":{"enc":"dict","dict":["Priya","Sam","Lee"],"idx":[0,1,0,2,1,2,0,1]},"stage":{"enc":"dict","dict":["Won","Open","Lost"],"idx":[0,1,0,1,2,0,1,0]},"value":{"enc":"raw","v":[12400,8200,15600,4300,9100,22750,6400,18300]},"closed":{"enc":"raw","v":["2026-01-14","2026-02-03","2026-02-19","2026-03-02","2026-03-11","2026-03-24","2026-04-08","2026-04-21"]},"prob":{"enc":"raw","v":[1,0.4,1,0.25,0,1,0.6,1]}},"totals":{"value":"sum","weighted":"sum","prob":"avg"},"condfmt":{"value":[{"kind":"cellValue","op":">","value":15000,"style":{"bg":"#e7f5ec","color":"#14532d"}}]},"steps":[{"op":"import","from":"the starter workbook","at":"","rows":8,"note":"Typed in, not imported — replace it with your own data."}]},{"id":"sheet-scratch","name":"Scratch","kind":"canvas","cols":{"A":150,"B":130,"C":30,"D":340},"rows":{"1":56},"cells":{"A1":{"v":"Scratch","bold":true},"D1":{"v":"Typed by CELL: put anything anywhere, and =SUM( below the numbers. The Pipeline tab is typed by COLUMN — it knows exactly which rows exist.","color":"#5B6B80","wrap":true},"A3":{"v":"From the Pipeline","bold":true},"A4":{"v":"Total value"},"B4":{"f":"=SUM(Pipeline!D1:D8)","format":"£#,##0"},"A5":{"v":"Weighted"},"B5":{"f":"=SUM(Pipeline!G1:G8)","format":"£#,##0"},"A6":{"v":"Confidence"},"B6":{"f":"=B5/B4","format":"0%"},"A8":{"v":"What if","bold":true},"A9":{"v":"Target"},"B9":{"v":100000,"format":"£#,##0"},"A10":{"v":"Gap to target"},"B10":{"f":"=B9-B5","format":"£#,##0","bold":true,"bg":"#FFF4D6"}}}],"measures":{"Weighted pipeline":{"name":"Weighted pipeline","expr":"SUM(value * prob)","grain":"sheet-pipeline","additive":true,"unit":"GBP","desc":"Open value discounted by probability. Won counts in full; lost counts nothing."}},"theme":{"background":"#FFFFFF","color":"#1E2A3A","accent":"#F7A600","fontFamily":"ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif"}}

const BLOCK = /(<script type="application\/bento\+json" id="bento-doc">)([\s\S]*?)(<\/script>)/

/** A file URL of `shellUrl` with the sample spliced in; removed on exit. */
export function sampleShell(shellUrl) {
  const shell = readFileSync(fileURLToPath(shellUrl), 'utf8')
  if (!BLOCK.test(shell)) throw new Error('#bento-doc not found in the built shell')
  const dir = mkdtempSync(join(tmpdir(), 'dash-sample-'))
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'Bento_Dash.bento.html')
  const json = JSON.stringify(DASH_SAMPLE).replace(/</g, '\\u003c')
  writeFileSync(file, shell.replace(BLOCK, (_, a, _b, c) => a + json + c))
  return pathToFileURL(file).href
}
