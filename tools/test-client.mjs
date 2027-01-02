// 客户端 bundle 自检（纯函数 + composer 事件；不依赖浏览器 / 网络）
// 运行：npm test   （node tools/test-client.mjs）
//
// 做法：给 client.js 提供最小化的 window/document/localStorage/fetch 桩，
// 捕获 window.__ModuleLoader__.load(...) 注册的工厂，再调用工厂拿到 exports，
// 然后断言 exports.__test 里的纯函数。这些函数是消息解析与编号的核心，回归风险最高。
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const SOURCE = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')

let captured = null
globalThis.window = {
  __ModuleLoader__: { load: (spec) => { captured = spec } },
  getSelection: () => null,
  addEventListener() {},
  removeEventListener() {},
  innerWidth: 1280,
  innerHeight: 800,
}
const fakeElement = () => ({
  style: {},
  className: '',
  textContent: '',
  dataset: {},
  classList: { add() {}, remove() {}, toggle() {} },
  setAttribute() {},
  getAttribute() { return null },
  appendChild() {},
  addEventListener() {},
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 } },
})
globalThis.document = {
  createElement: fakeElement,
  createDocumentFragment: () => ({ appendChild() {} }),
  createTextNode: (t) => ({ nodeValue: t }),
  createTreeWalker: () => ({ nextNode: () => null }),
  head: { appendChild() {} },
  body: { appendChild() {} },
  querySelectorAll: () => [],
  addEventListener() {},
  removeEventListener() {},
}
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} }
globalThis.fetch = () => Promise.reject(new Error('offline (test)'))
globalThis.requestAnimationFrame = () => 0
globalThis.cancelAnimationFrame = () => {}
globalThis.MutationObserver = class { observe() {} disconnect() {} }
globalThis.NodeFilter = { SHOW_TEXT: 4 }

// 以 data: URL 作为 ESM 加载 —— 源文件是"注册工厂"的脚本，不导出任何东西
await import('data:text/javascript;charset=utf-8,' + encodeURIComponent(SOURCE))

assert.ok(captured, 'client.js 应调用 window.__ModuleLoader__.load(...)')
assert.equal(captured.id, 'dsh-quote-annotate-pro')
const api = captured.factory((name) => (name === 'react' ? {} : {}))
const { buildQuoteHeader, nextAnnotationNo, annotationNoOf, parseQuoteBlock, snippetOf, anchorLabelOf, roleText,
  stripQuoteBlocks, renderAnnotationBlock, renderAnnotationSection, sortAnnotations, draftHasAnnotation, reconcileDraftAnnotations,
  looksLikeQuoteFragment, removeBlockFromDraft, renumberAnnotationsInDraft,
  docSourceLabel, pathOfFileAddress, fileNameOfPath, pathRelativeTo, docSourceOf, docProbes, buildDocNotesBatch,
  docFileNameOfHeader, parseDocSourceHeader, fileResourceAddress, docNotesStore, docNotesStorageKey, noteWhereLabel,
  normalizeExcelSelection, excelSheetLabel, excelLocationOf, isExcelPath, normalizeExcelMeta, stripExcelSourceSuffix,
  carryComposerChips, setDraftKeepingChips, decodeDraftQuote, nativeSurfaceRect,
  imageFilesOf, handleImagePaste,
  quoteContextOf, sanitizeHeaderText, countOccurrences } = api.__test

test('roleText / anchorLabelOf：轮次与角色文案', () => {
  assert.equal(roleText('assistant-step'), 'DSH 回复')
  assert.equal(roleText('user'), '你的消息')
  assert.equal(roleText(null, 'tool-call'), '工具调用')
  assert.equal(anchorLabelOf({ turn: 0, role: 'user' }), '第1轮 · 你的消息')
  assert.equal(anchorLabelOf({ turn: 4, kind: 'assistant-step' }), '第5轮 · DSH 回复')
  assert.equal(anchorLabelOf({}), '')
})

test('buildQuoteHeader：带编号 / 旧格式 / 空', () => {
  assert.equal(buildQuoteHeader({ turn: 4, role: 'assistant-step' }, 2), '【批注 2 · 第5轮 · DSH 回复】')
  assert.equal(buildQuoteHeader({ turn: 0, role: 'user' }), '【引用 · 第1轮 · 你的消息】')
  assert.equal(buildQuoteHeader({}, undefined), '')
})

test('nextAnnotationNo：草稿内编号（空 → 1，取最大 + 1）', () => {
  assert.equal(nextAnnotationNo(''), 1)
  assert.equal(nextAnnotationNo('你好'), 1)
  assert.equal(nextAnnotationNo('【批注 1 · 第3轮 · DSH 回复】\n原文'), 2)
  assert.equal(nextAnnotationNo('【批注 1 · 第1轮 · 你的消息】\nA\n\n批注：x\n\n【批注 3 · 第2轮 · DSH 回复】\nB'), 4)
  assert.equal(nextAnnotationNo('旧格式【引用 · 第1轮 · 你的消息】\n原文'), 1)
})

test('annotationNoOf：从位置行取编号（旧格式 → null）', () => {
  assert.equal(annotationNoOf('【批注 7 · 第3轮 · DSH 回复】'), 7)
  assert.equal(annotationNoOf('【批注 1 · 第1轮 · 你的消息（请按「Annotation 1：」格式回应）】'), 1)
  assert.equal(annotationNoOf('【引用 · 第1轮 · 你的消息】'), null)
  assert.equal(annotationNoOf(''), null)
})

test('parseQuoteBlock：新格式（原文 + 批注）', () => {
  const raw = '【批注 2 · 第5轮 · DSH 回复】\n选中的原文片段\n\n批注：这条不太对'
  const r = parseQuoteBlock(raw)
  assert.ok(r)
  assert.equal(r.no, 2)
  assert.equal(r.header, '【批注 2 · 第5轮 · DSH 回复】')
  assert.equal(r.quote, '选中的原文片段')
  assert.equal(r.comment, '这条不太对')
  assert.equal(r.before, '')
  assert.match(r.rest, /批注：这条不太对/)
})

test('parseQuoteBlock：多行原文 / 前置文本 / 旧格式', () => {
  const raw = '开头的一句话【引用 · 第2轮 · 你的消息】\n第一行\n第二行\n\n批注：补充说明\n结尾'
  const r = parseQuoteBlock(raw)
  assert.ok(r)
  assert.equal(r.no, null)
  assert.equal(r.before, '开头的一句话')
  // 多行原文按换行保留（渲染侧 white-space:pre-wrap，能看到原始段落结构）
  assert.equal(r.quote, '第一行\n第二行')
  assert.equal(r.comment, '补充说明')
  assert.match(r.rest, /结尾/)
})

test('parseQuoteBlock：原文里含空行（多段划词）不被截断', () => {
  // 多段划词选中时，原文本身就带空行；旧实现遇空行即收块，第 2 段会被漏成正文
  const raw = '【批注 1 · 第10轮 · DSH 回复】\n还能继续跑的\n\n已部署但未重测的：\nTC-TR-023\n\n批注：先跑这两条'
  const r = parseQuoteBlock(raw)
  assert.ok(r)
  assert.equal(r.quote, '还能继续跑的\n\n已部署但未重测的：\nTC-TR-023')
  assert.equal(r.comment, '先跑这两条')
})

test('parseQuoteBlock：正文遇到下一个位置行即结束', () => {
  const raw = '【批注 1 · 第1轮 · 你的消息】\n原文A\n\n【批注 2 · 第2轮 · 你的消息】\n原文B\n\n批注：y'
  const r = parseQuoteBlock(raw)
  assert.ok(r)
  assert.equal(r.quote, '原文A')
  assert.equal(r.comment, '') // 下一块的评语不能归到这一块，即使旧草稿没有空评语行。
  assert.equal(r.rest.indexOf('【批注 2'), 0)
})

test('parseQuoteBlock：解析不了时返回 null', () => {
  assert.equal(parseQuoteBlock('没有位置行的一段文字\n原文'), null)
  assert.equal(parseQuoteBlock('【批注 1 · 第1轮 · 你的消息】'), null)
  assert.equal(parseQuoteBlock(''), null)
})

test('snippetOf：输入框引用条只显示原文（不显示位置行/批注）', () => {
  assert.equal(snippetOf('【批注 1 · 第1轮 · 你的消息】\n选中的原文\n\n批注：这条不对'), '选中的原文')
  assert.equal(snippetOf('【引用 · 第2轮 · DSH 回复】\n> 旧格式原文'), '旧格式原文')
  assert.equal(snippetOf(''), '')
})

test('stripQuoteBlocks：剥掉所有引用块，留下用户自己的文字', () => {
  const draft = '我的问题\n\n【批注 1 · 第1轮 · 你的消息】\n原文A\n\n批注：x\n\n【批注 2 · 第2轮 · DSH 回复】\n原文B\n\n批注：y\n尾巴'
  assert.equal(stripQuoteBlocks(draft), '我的问题\n\n尾巴')
  assert.equal(stripQuoteBlocks(''), '')
  assert.equal(stripQuoteBlocks('没有批注的草稿'), '没有批注的草稿')
  // 只有块、没有用户文字 → 空串（重建时不会留下空段落）
  assert.equal(stripQuoteBlocks('【批注 1 · 第1轮 · 你的消息】\n原文A'), '')
})

test('renderAnnotationBlock：位置行 + 原文 + 批注；首条带回复格式指令', () => {
  const e = { turn: 1, kind: 'assistant-step', quote: '原文A', comment: '不太对' }
  assert.equal(renderAnnotationBlock(e, 2), '【批注 2 · 第2轮 · DSH 回复】\n原文A\n\n批注：不太对')
  const withIns = renderAnnotationBlock(e, 1, { instruction: true })
  assert.match(withIns, /^【批注 1 · 第2轮 · DSH 回复（本条消息里的批注请按「Annotation 1：」/)
  // 空评语仍保留边界，插入后可继续写评语；没有位置信息时只剩编号
  assert.equal(renderAnnotationBlock({ quote: 'Q' }, 3), '【批注 3】\nQ\n\n批注：')
})

test('renderAnnotationSection：重编号 1..N，只有首条带指令', () => {
  assert.equal(renderAnnotationSection([]), '')
  const out = renderAnnotationSection([
    { turn: 0, kind: 'user', quote: 'A', comment: 'a' },
    { turn: 2, kind: 'assistant-step', quote: 'B', comment: '' },
  ])
  const blocks = out.split('\n【批注')
  assert.equal(blocks.length, 2)
  assert.equal(out.includes('\n\n【批注'), false)
  assert.match(out, /^【批注 1 · 第1轮 · 你的消息/)
  assert.ok(out.includes('【批注 2 · 第3轮 · DSH 回复】\nB'))
  assert.equal((out.match(/请按「Annotation/g) || []).length, 1)
})

test('sortAnnotations：按轮次 → 同一轮内 DOM 顺序 → 点击时间', () => {
  const dom = { k1: 5, k2: 2, k3: 0 }
  const list = [
    { anchorKey: 'k3', turn: 4, at: 1 },
    { anchorKey: 'k1', turn: 0, at: 2 },
    { anchorKey: 'k2', turn: 0, at: 3 },
  ]
  const ordered = sortAnnotations(list, (k) => (k in dom ? dom[k] : -1))
  assert.deepEqual(ordered.map((e) => e.anchorKey), ['k2', 'k1', 'k3'])
  // 轮次未知的排在最后；不传 domIndexOf 时退化为按点击时间
  const noTurn = sortAnnotations([{ anchorKey: 'a', turn: null, at: 9 }, { anchorKey: 'b', turn: 1, at: 8 }])
  assert.equal(noTurn[1].anchorKey, 'a')
  // 不改原数组
  assert.equal(list[0].anchorKey, 'k3')
})

test('draftHasAnnotation：草稿里还有这条原文才保留（删掉的不复活）', () => {
  const draft = '【批注 1 · 第1轮 · 你的消息】\n选中的原文\n\n批注：x'
  assert.equal(draftHasAnnotation(draft, { quote: '选中的原文' }), true)
  assert.equal(draftHasAnnotation(draft, { quote: '别的原文' }), false)
  assert.equal(draftHasAnnotation(draft, { quote: '' }), false)
})

test('looksLikeQuoteFragment：删了一半的位置行也要认出来（否则残片露在输入框里）', () => {
  assert.equal(looksLikeQuoteFragment('【批注 1 · 第3轮 · DSH 回复'), true)
  assert.equal(looksLikeQuoteFragment('（本条消息里的批注请按「Annotation 1：」「Annotation 2：」…逐条回应；没有批注的消息不要用 Annotation 格式）'), true)
  assert.equal(looksLikeQuoteFragment('批注 1 · 第3轮'), true)
  assert.equal(looksLikeQuoteFragment('· 第14轮 · DSH 回复'), true)
  assert.equal(looksLikeQuoteFragment('引用 · 第2轮'), true)
  assert.equal(looksLikeQuoteFragment('批注'), true) // 删到只剩一个词（用户截图里的残片）
  assert.equal(looksLikeQuoteFragment('批注 2'), true)
  assert.equal(looksLikeQuoteFragment('〔位置行'), true)
  assert.equal(looksLikeQuoteFragment('第3轮 · DSH 回复'), true) // 词头被删、但还带分隔点
  assert.equal(looksLikeQuoteFragment('我自己写的普通文字'), false)
  assert.equal(looksLikeQuoteFragment('第3轮的答案不对'), false) // 用户自己的短句，不能误伤
  assert.equal(looksLikeQuoteFragment('引用：'), false) // 冒号不是位置行的分隔符（issue #7）
  assert.equal(looksLikeQuoteFragment('第3轮 DSH 回复'), false) // 没有分隔点，可能是用户在说事
  assert.equal(looksLikeQuoteFragment(''), false)
})

// issue #7：残片启发式把用户自己写的内容整行删掉（数据丢失）
test('looksLikeQuoteFragment：用户自己的 markdown 链接 / 【】标题 / 普通句子都不许认领', () => {
  const userLines = [
    '[dsh-quote-annotate-pro](https://github.com/zhao-guang-ai/dsh-quote-annotate-pro)',
    '- [ ] 待办：补测试',
    '![截图](./docs/images/01-hero.png)',
    '【重要】先改这个',
    '【注意】这里有坑',
    '引用：官方文档说要先装依赖',
    'Annotation 2 是错的',
    '第3轮 你说了啥',
    'Turn 4 的解释不够清楚',
    '批注功能挺好用的',
    'Quoted text is fine here',
  ]
  for (const line of userLines) {
    assert.equal(looksLikeQuoteFragment(line), false, `不该认领：${line}`)
  }
  // 真的残片仍然要认出来
  assert.equal(looksLikeQuoteFragment('【引用 · 第12轮 · DSH 回复】'), true)
  assert.equal(looksLikeQuoteFragment('【批注 2 · 第3轮 · 你的消息（请按「Annotation 2：」…）】'), true)
  assert.equal(looksLikeQuoteFragment('引用 · 第14轮'), true)
  assert.equal(looksLikeQuoteFragment('批注 1 · 第3轮'), true)
  assert.equal(looksLikeQuoteFragment('（本条消息里的批注请按「Annotation 1：」「Annotation 2：」…逐条回应；没有批注的消息不要用 Annotation 格式）'), true)
  assert.equal(looksLikeQuoteFragment('【批注 2'), true)
})

test('stripQuoteBlocks：用户自己写的链接/标题行不会被当残片吞掉', () => {
  const draft = [
    '[参考链接](https://example.com/a)',
    '【重要】先看这一段',
    '引用：官方文档这么写',
    '',
    '【批注 1 · 第1轮 · 你的消息】',
    '选中的原文',
    '',
    '批注：改一下',
    '',
    '我的问题',
  ].join('\n')
  assert.equal(stripQuoteBlocks(draft, ['选中的原文']), [
    '[参考链接](https://example.com/a)',
    '【重要】先看这一段',
    '引用：官方文档这么写',
    '',
    '我的问题',
  ].join('\n').replace(/\n{3,}/g, '\n\n'))
})

test('stripQuoteBlocks：块、孤儿评语、删除残片都不留，用户文字按原顺序保留', () => {
  const draft = [
    '开头一句',
    '【批注 1 · 第1轮 · 你的消息（请按「Annotation 1：」…逐条回应）】',
    '第一段原文',
    '',
    '批注：评语一',
    '',
    '中间一句',
    '（请按「Annotation 1：」…逐条回应）',
    '· 第14轮 · DSH 回复',
    '',
    '结尾一句',
  ].join('\n')
  const out = stripQuoteBlocks(draft)
  // 用户自己写的段落之间的空行保留（只清掉块与残片）
  assert.equal(out, '开头一句\n\n中间一句\n结尾一句')
  assert.equal(out.includes('第一段原文'), false)
  assert.equal(out.includes('评语一'), false)
  assert.equal(out.includes('第14轮'), false)
})

test('removeBlockFromDraft：只删目标块，别的块和用户文字都保留', () => {
  const draft = '先说一句\n\n【批注 1 · 第1轮 · 你的消息（本条消息里的批注请按「Annotation 1：」「Annotation 2：」…逐条回应；没有批注的消息不要用 Annotation 格式）】\n第一段原文\n\n批注：第一条评语\n\n【批注 2 · 第3轮 · DSH 回复】\n第二段原文\n\n批注：第二条评语'
  const out = removeBlockFromDraft(draft, '第二段原文', '第二条评语')
  assert.ok(out.startsWith('先说一句'), out)
  assert.ok(out.includes('第一段原文'), out)
  assert.ok(out.includes('批注：第一条评语'), out)
  assert.equal(out.includes('第二段原文'), false)
  assert.equal(out.includes('第二条评语'), false)
  assert.equal(/批注 2/.test(out), false)
  // 找不到原文时原样返回（不做破坏性删除）
  assert.equal(removeBlockFromDraft(draft, '不存在的原文', ''), draft)
})

test('removeBlockFromDraft：原文跨多行也能整块删掉', () => {
  const draft = '【批注 1 · 第1轮 · 你的消息】\n第一行原文\n第二行原文\n\n批注：评语\n\n尾巴'
  const out = removeBlockFromDraft(draft, '第一行原文\n第二行原文', '评语')
  assert.equal(out, '尾巴')
})

test('removeBlockFromDraft：quote 只含正文首行时，后续正文一并删掉', () => {
  // 历史草稿 / 手工插入的块，调用方可能只拿到首行；不应残留后续正文行
  const draft = '【批注 1 · 第1轮 · 你的消息】\n一行\n二行\n\n批注：x\n\n尾巴'
  assert.equal(removeBlockFromDraft(draft, '一行', 'x'), '尾巴')
})

test('removeBlockFromDraft：多段正文（内含空行）整块删掉', () => {
  const draft = '问题\n\n【批注 1 · 第10轮 · DSH 回复】\n段一\n\n段二\nTC-023\n\n批注：先跑'
  assert.equal(removeBlockFromDraft(draft, '段一\n\n段二\nTC-023', '先跑'), '问题')
})

test('removeBlockFromDraft：两块相邻时只删目标块，不误伤下一块', () => {
  const draft = '【批注 1 · 第1轮 · 你】\n原文A\n\n批注：a\n\n【批注 2 · 第2轮 · 你】\n原文B\n\n批注：b'
  assert.equal(
    removeBlockFromDraft(draft, '原文A', 'a'),
    '【批注 2 · 第2轮 · 你】\n原文B\n\n批注：b',
  )
})

test('stripQuoteBlocks：多段正文（内含空行）也被整体剥掉', () => {
  const draft = '问题\n\n【批注 1 · 第10轮 · DSH 回复】\n段一\n\n段二\nTC-023\n\n批注：先跑\n\n尾巴'
  assert.equal(stripQuoteBlocks(draft), '问题\n\n尾巴')
})

test('stripQuoteBlocks：块没有评语时，块后用户文字不被吞掉（传入已知原文）', () => {
  // 用户把「批注：…」整行删掉（或插入时就没写评语）后，块后紧接着写自己的话：
  // 只靠评语行收块会把这段用户文字一起吞掉 → 再插一条批注时被静默删除。
  const draft = '【批注 1 · 第1轮 · 你的消息】\n原文一\n原文二\n\n我自己想说的话'
  assert.equal(stripQuoteBlocks(draft, ['原文一\n原文二']), '我自己想说的话')
  // 多段正文（内含空行）时同样按已知原文收块
  const multi = '【批注 1 · 第10轮 · DSH 回复】\n段一\n\n段二\n\n我要补一句'
  assert.equal(stripQuoteBlocks(multi, ['段一\n\n段二']), '我要补一句')
  // 不传已知原文时保持原行为（没有块边界可依据，只能吞到结尾）
  assert.equal(stripQuoteBlocks(draft), '')
})

test('renumberAnnotationsInDraft：按顺序重编号，指令只留在第一条', () => {
  const draft = '【批注 3 · 第1轮 · 你的消息】\nA\n\n【批注 7 · 第3轮 · DSH 回复】\nB'
  const out = renumberAnnotationsInDraft(draft)
  const lines = out.split('\n')
  assert.match(lines[0], /^【批注 1 · 第1轮 · 你的消息（本条消息里的批注请按「Annotation/)
  assert.equal(lines[3], '【批注 2 · 第3轮 · DSH 回复】')
  assert.equal((out.match(/请按「Annotation/g) || []).length, 1)
})
// ---------- 文档来源（上游化自 DoggyHU fork）：文件路径 / 地址解码 / 位置行 ----------

// ---------- 文档来源（本 fork 新增）：文件路径 / 地址解码 / 位置行 ----------

test('fileNameOfPath / pathRelativeTo：路径展示', () => {
  assert.equal(fileNameOfPath('D:\\a\\b\\测试文档.docx'), '测试文档.docx')
  assert.equal(fileNameOfPath('a/b/c.md'), 'c.md')
  assert.equal(fileNameOfPath(''), '')
  assert.equal(pathRelativeTo('D:\\ws\\sidebar-test\\测试文档.docx', 'D:\\ws'), 'sidebar-test\\测试文档.docx')
  assert.equal(pathRelativeTo('D:\\ws\\x.md', 'd:/WS/'), 'x.md')
  assert.equal(pathRelativeTo('E:\\other\\x.md', 'D:\\ws'), 'E:\\other\\x.md')
})

test('pathOfFileAddress：dsh-resource 地址解码', () => {
  assert.equal(pathOfFileAddress('dsh-resource://file/session/sess-1/docs/a%20b.md'), 'docs/a b.md')
  assert.equal(pathOfFileAddress('dsh-resource://file/absolute/D%3A/tmp/x.md'), 'D:/tmp/x.md')
  assert.equal(pathOfFileAddress('dsh-resource://file/other/x'), null)
  assert.equal(pathOfFileAddress('http://x'), null)
  assert.equal(pathOfFileAddress(undefined), null)
})

test('buildQuoteHeader：文档来源带路径与行号/页码，聊天格式不变', () => {
  const doc = { filePath: 'D:\\ws\\sidebar-test\\测试文档.docx' }
  // 测试环境拿不到会话 cwd → 按绝对路径展示
  assert.equal(buildQuoteHeader(doc, 1), '【批注 1 · 文件 · D:\\ws\\sidebar-test\\测试文档.docx】')
  assert.equal(buildQuoteHeader({ ...doc, line: 12 }, 2), '【批注 2 · 文件 · D:\\ws\\sidebar-test\\测试文档.docx:L12】')
  assert.equal(buildQuoteHeader({ ...doc, page: 3 }, 3), '【批注 3 · 文件 · D:\\ws\\sidebar-test\\测试文档.docx:p3】')
  // 聊天消息选区仍然只带轮次/角色（路径字段不参与）
  assert.equal(buildQuoteHeader({ turn: 2, role: 'user' }, 1), '【批注 1 · 第3轮 · 你的消息】')
})

test('docSourceLabel：无路径/无行号时退回旧形态', () => {
  assert.equal(docSourceLabel({}), '')
  assert.equal(docSourceLabel({ filePath: '' }), '')
  assert.equal(docSourceLabel({ filePath: 'D:\\ws\\a.md', line: 0 }), 'D:\\ws\\a.md')
})

test('parseQuoteBlock：文件来源的位置行同样可解析（原文/批注不受影响）', () => {
  const raw = '【批注 1 · 文件 · sidebar-test\\测试文档.docx】\n用于测试 better-sidebar 对 Word 文档的预览效果。\n\n批注：测试1 来自哪？'
  const r = parseQuoteBlock(raw)
  assert.ok(r)
  assert.equal(r.no, 1)
  assert.equal(r.quote, '用于测试 better-sidebar 对 Word 文档的预览效果。')
  assert.equal(r.comment, '测试1 来自哪？')
})

// ---------- 文档来源判定（最小 DOM 桩）：聊天选区不得产生文件来源 ----------

function matchesSelector(el, selector) {
  const part = String(selector || '').trim()
  const withValue = /^\[([\w-]+)="([^"]*)"\]$/.exec(part)
  if (withValue) return el.attrs != null && el.attrs[withValue[1]] === withValue[2]
  const presence = /^\[([\w-]+)\]$/.exec(part)
  if (presence) return el.attrs != null && Object.prototype.hasOwnProperty.call(el.attrs, presence[1])
  return false
}

function makeEl(attrs = {}, parent = null) {
  const el = {
    attrs,
    parentElement: parent,
    isConnected: true,
    contains(other) {
      let cur = other
      while (cur) {
        if (cur === el) return true
        cur = cur.parentElement
      }
      return false
    },
    closest(selector) {
      let cur = el
      while (cur) {
        for (const one of String(selector).split(',')) {
          if (matchesSelector(cur, one)) return cur
        }
        cur = cur.parentElement
      }
      return null
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(el.attrs, name) ? el.attrs[name] : null
    },
  }
  return el
}

test('docSourceOf：聊天选区 → null；预览选区 → 探针路径 / 地址兜底 / 行号', () => {
  // 1) 聊天消息选区：祖先链里没有任何预览容器 → 不产生文件来源
  const chatRow = makeEl({ 'data-chat-anchor-key': 'k1' })
  const chatText = makeEl({}, chatRow)
  assert.equal(docSourceOf(chatText), null)

  // 2) 文档预览：探针在头部、选区在正文，共同祖先是预览根 → 取探针登记的路径 + 行号
  const previewRoot = makeEl({ 'data-slot': 'sidebar.right.tab.document' }, document.body)
  const header = makeEl({}, previewRoot)
  const probeNode = makeEl({ 'data-dshq-doc-path': 'D:\\ws\\a.docx' }, header)
  const body = makeEl({}, previewRoot)
  const lineEl = makeEl({ 'data-textpreview-line': '12' }, body)
  const anchorEl = makeEl({}, lineEl)
  const entry = { node: probeNode, path: 'D:\\ws\\a.docx' }
  docProbes.add(entry)
  try {
    assert.deepEqual(docSourceOf(anchorEl), { path: 'D:\\ws\\a.docx', line: 12, page: null })
  } finally {
    docProbes.delete(entry)
  }

  // 3) 文本类兜底：没有探针时用 data-textpreview-url 的资源地址解码
  const textRoot = makeEl({ 'data-textpreview-url': 'dsh-resource://file/session/s1/docs/a%20b.md' }, document.body)
  const textEl = makeEl({}, textRoot)
  assert.equal(docSourceOf(textEl).path, 'docs/a b.md')
})


// ---------- 文件批注列表（本 fork 新增）：收集 → 展开/删除 → 全部发送 ----------

test('noteWhereLabel：页码优先、行号其次、都没有就不显示', () => {
  assert.equal(noteWhereLabel({ page: 3 }), '第3页')
  assert.equal(noteWhereLabel({ page: 0, line: 12 }), '第12行')
  assert.equal(noteWhereLabel({}), '')
  assert.equal(noteWhereLabel({ page: null, line: null }), '')
})

test('docNotesStorageKey：按会话 + 文件路径隔离', () => {
  assert.equal(docNotesStorageKey('s1', 'D:\\ws\\a.pdf'), 's1|D:\\ws\\a.pdf')
  assert.notEqual(docNotesStorageKey('s1', 'D:\\ws\\a.pdf'), docNotesStorageKey('s2', 'D:\\ws\\a.pdf'))
  assert.notEqual(docNotesStorageKey('s1', 'D:\\ws\\a.pdf'), docNotesStorageKey('s1', 'D:\\ws\\b.pdf'))
})

test('docNotesStore：添加 / 快照 / 删除 / 清空（跨文件隔离）', () => {
  const sid = 'test-session'
  const a = 'D:\\ws\\a.pdf'
  const b = 'D:\\ws\\b.docx'
  docNotesStore.clear(sid, a)
  docNotesStore.clear(sid, b)
  const first = docNotesStore.add(sid, a, { quote: '原文一', comment: '意见一', page: 2 })
  const second = docNotesStore.add(sid, a, { quote: '原文二', comment: '', line: 7 })
  assert.equal(docNotesStore.get(sid, a).length, 2)
  assert.equal(docNotesStore.get(sid, b).length, 0)
  assert.equal(first.quote, '原文一')
  assert.equal(second.line, 7)
  assert.deepEqual(docNotesStore.get(sid, a).map((n) => n.quote), ['原文一', '原文二'])
  assert.equal(docNotesStore.remove(sid, a, first.id), true)
  assert.deepEqual(docNotesStore.get(sid, a).map((n) => n.quote), ['原文二'])
  assert.equal(docNotesStore.clear(sid, a), 1)
  assert.equal(docNotesStore.get(sid, a).length, 0)
  assert.equal(docNotesStore.remove(sid, a, 'missing'), false)
})

test('buildDocNotesBatch：一次性发送的文本格式（编号 / 路径 / 页码行号 / 首条指令）', () => {
  const path = 'D:\\ws\\sidebar-test\\测试文档.pdf'
  const text = buildDocNotesBatch([
    { quote: '第一段原文', comment: '这条不对', page: 2 },
    { quote: '第二段原文', comment: '', line: 12 },
  ], { path })
  const expected = '【批注 1 · 文件 · ' + path + ':p2（本条消息里的批注请按「Annotation 1：」「Annotation 2：」…逐条回应；没有批注的消息不要用 Annotation 格式）】'
    + '\n第一段原文\n\n批注：这条不对'
    + '\n\n【批注 2 · 文件 · ' + path + ':L12】\n第二段原文\n\n批注：'
  assert.equal(text, expected)
  // 只处理有原文的条目；空列表返回空串
  assert.equal(buildDocNotesBatch([{ quote: '   ', comment: 'x' }], { path }), '')
  assert.equal(buildDocNotesBatch([], { path }), '')
  assert.equal(buildDocNotesBatch(null, { path }), '')
})

test('buildDocNotesBatch：第一条才有回复格式指令，且聊天来源不受影响', () => {
  const text = buildDocNotesBatch([
    { quote: 'A', comment: 'a' },
    { quote: 'B', comment: 'b' },
  ], { path: 'D:\\ws\\a.docx' })
  assert.equal((text.match(/请按「Annotation 1：」/g) || []).length, 1)
  assert.equal(text.indexOf('【批注 1 · 文件 · '), 0)
  assert.equal(text.includes('【批注 2 · 文件 · D:\\ws\\a.docx】'), true)
})

test('buildDocNotesBatch：startNo 接着输入框里已有编号（且不再插回复指令）', () => {
  const text = buildDocNotesBatch([{ quote: 'A', comment: '' }], { path: 'D:\\ws\\a.pdf', startNo: 4 })
  assert.equal(text.startsWith('【批注 4 · 文件 · D:\\ws\\a.pdf】'), true)
  assert.equal(text.includes('请按「Annotation 1：」'), false)
})

test('docNotesStore.update：编辑评语（保留原文；缺失 id 返回 false）', () => {
  const sid = 'test-edit-session'
  const path = 'D:\\ws\\edit.pdf'
  docNotesStore.clear(sid, path)
  const note = docNotesStore.add(sid, path, { quote: '原文', comment: '旧意见', page: 1 })
  assert.equal(docNotesStore.update(sid, path, note.id, { comment: '新意见' }), true)
  const after = docNotesStore.get(sid, path)[0]
  assert.equal(after.quote, '原文')
  assert.equal(after.comment, '新意见')
  assert.equal(docNotesStore.update(sid, path, 'missing', { comment: 'x' }), false)
})

test('buildQuoteHeader：文档来源带文件路径 / 行号 / 页码', () => {
  assert.equal(buildQuoteHeader({ filePath: 'D:\ws\a.docx' }, 1), '【批注 1 · 文件 · D:\ws\a.docx】')
  assert.equal(buildQuoteHeader({ filePath: 'D:\ws\a.txt', line: 12 }, 2), '【批注 2 · 文件 · D:\ws\a.txt:L12】')
  assert.equal(buildQuoteHeader({ filePath: 'D:\ws\a.pdf', page: 3 }, 3), '【批注 3 · 文件 · D:\ws\a.pdf:p3】')
})

test('renderAnnotationBlock：文件来源块 + 首条回复指令', () => {
  const e = { filePath: 'D:\ws\a.pdf', page: 2, quote: '原文', comment: '意见' }
  assert.equal(renderAnnotationBlock(e, 2), '【批注 2 · 文件 · D:\ws\a.pdf:p2】\n原文\n\n批注：意见')
  assert.match(renderAnnotationBlock(e, 1, { instruction: true }), /^【批注 1 · 文件 · D:\ws\a\.pdf:p2（本条消息里的批注请按「Annotation 1：」/)
})

test('sortAnnotations：文件批注（没有轮次）排在聊天批注之后', () => {
  const list = [
    { filePath: 'D:\ws\a.pdf', quote: 'F', at: 1 },
    { anchorKey: 'k', turn: 1, quote: 'C', at: 2 },
  ]
  const out = sortAnnotations(list, () => 0)
  assert.deepEqual(out.map((e) => e.quote), ['C', 'F'])
})

test('docFileNameOfHeader：从文档位置行取文件名（聊天位置行返回空）', () => {
  assert.equal(docFileNameOfHeader('【批注 1 · 文件 · sidebar-test/测试文档.docx】'), '测试文档.docx')
  assert.equal(docFileNameOfHeader('【批注 2 · 文件 · D:/ws/a.pdf:p3】'), 'a.pdf')
  assert.equal(docFileNameOfHeader('【批注 3 · 文件 · D:/ws/a.txt:L12】'), 'a.txt')
  assert.equal(docFileNameOfHeader('【批注 1 · 第3轮 · DSH 回复】'), '')
  assert.equal(docFileNameOfHeader(''), '')
})

test('removeBlockFromDraft：多行原文的块一次删干净（清空输入框后不留残句）', () => {
  const draft = '【批注 1 · 第1轮 · 你的消息】\n第一行原文\n第二行原文\n\n批注：45\n\n尾巴'
  assert.equal(removeBlockFromDraft(draft, '第一行原文', '45'), '尾巴')
  // 只剩孤立评语行（原文已被手动删掉）：按评语把它清掉
  assert.equal(removeBlockFromDraft('批注：45\n尾巴', '不存在的原文', '45'), '尾巴')
  // 找不到原文、也没有评语：原样返回
  assert.equal(removeBlockFromDraft('尾巴', '不存在的原文', ''), '尾巴')
})

test('parseDocSourceHeader：从位置行取 路径 / 行号 / 页码', () => {
  assert.deepEqual(parseDocSourceHeader('【批注 1 · 文件 · sidebar-test/测试文档.docx】'), { path: 'sidebar-test/测试文档.docx', line: null, page: null })
  assert.deepEqual(parseDocSourceHeader('【批注 2 · 文件 · a/b.py:L12】'), { path: 'a/b.py', line: 12, page: null })
  assert.deepEqual(parseDocSourceHeader('【批注 3 · 文件 · x.pdf:p3】'), { path: 'x.pdf', line: null, page: 3 })
  assert.deepEqual(parseDocSourceHeader('【批注 1 · 第3轮 · DSH 回复】'), { path: '', line: null, page: null })
})

test('fileResourceAddress：相对路径走 session，绝对路径走 absolute（供 openResource 打开）', () => {
  assert.equal(fileResourceAddress('s1', 'a/b c.txt'), 'dsh-resource://file/session/s1/a/b%20c.txt')
  assert.equal(fileResourceAddress('s1', 'D:/ws/a.docx'), 'dsh-resource://file/absolute/D%3A/ws/a.docx')
  assert.equal(fileResourceAddress('s1', ''), '')
})

test('parseDocSourceHeader：位置行内嵌「（请按…）」指令时也能正确取路径', () => {
  const header = '【批注 1 · 文件 · annotate-test/批注实验文档.docx:p1（本条消息里的批注请按「Annotation 1：」「Annotation 2：」…逐条回应；没有批注的消息不要用 Annotation 格式）】'
  assert.deepEqual(parseDocSourceHeader(header), { path: 'annotate-test/批注实验文档.docx', line: null, page: 1 })
  assert.equal(docFileNameOfHeader(header), '批注实验文档.docx')
})

test('normalizeExcelSelection：单格 / 区域 / 整行 / 整列', () => {
  assert.deepEqual(normalizeExcelSelection('A1'), { ref: 'A1', kind: 'cell' })
  assert.deepEqual(normalizeExcelSelection('A1:C3'), { ref: 'A1:C3', kind: 'range' })
  assert.deepEqual(normalizeExcelSelection('a1:c3'), { ref: 'A1:C3', kind: 'range' })
  assert.deepEqual(normalizeExcelSelection('A1:T3', { rowSelected: true }), { ref: '1:3', kind: 'row' })
  assert.deepEqual(normalizeExcelSelection('A1:A9', { colSelected: true }), { ref: 'A:A', kind: 'col' })
  assert.deepEqual(normalizeExcelSelection('B2', { rowSelected: true }), { ref: '2:2', kind: 'row' })
  assert.equal(normalizeExcelSelection(''), null)
  assert.equal(normalizeExcelSelection('选区的文字'), null)
})

test('excelLocationOf / excelSheetLabel：sheet 名按 Excel 规则加引号', () => {
  assert.equal(excelLocationOf('Sheet1', 'A1:C3'), 'Sheet1!A1:C3')
  assert.equal(excelLocationOf('2024 预算', 'B2'), "'2024 预算'!B2")
  assert.equal(excelLocationOf("It's", 'A1'), "'It''s'!A1")
  assert.equal(excelLocationOf('', 'A1'), '!A1') // sheet 名读不到：保留 `!`，别退化成裸 `:A1`
  assert.equal(excelLocationOf('Sheet1', ''), '')
})

test('normalizeExcelMeta：只保留合法字段（读回 localStorage 用）', () => {
  assert.deepEqual(normalizeExcelMeta({ sheet: 'S', ref: 'A1', kind: 'cell' }), { sheet: 'S', ref: 'A1', kind: 'cell' })
  assert.equal(normalizeExcelMeta({ ref: '' }), null)
  assert.equal(normalizeExcelMeta(null), null)
  assert.equal(normalizeExcelMeta({ ref: 'A1', kind: 'weird' }).kind, 'range')
})

test('docSourceLabel / buildQuoteHeader：Excel 选区写进位置行', () => {
  const item = { filePath: 'D:\\ws\\预算.xlsx', excel: { sheet: 'Sheet1', ref: 'A1:C3', kind: 'range' } }
  assert.equal(docSourceLabel(item), 'D:\\ws\\预算.xlsx:Sheet1!A1:C3')
  assert.equal(buildQuoteHeader(item, 2), '【批注 2 · 文件 · D:\\ws\\预算.xlsx:Sheet1!A1:C3】')
})

test('docNotesStore / buildDocNotesBatch：Excel 批注持久化并参与全部发送', () => {
  const sid = 'test-excel-session'
  const path = 'D:\\ws\\预算.xlsx'
  docNotesStore.clear(sid, path)
  docNotesStore.add(sid, path, { quote: 'Sheet1!A1:C3', comment: '把这里改成 0', excel: { sheet: 'Sheet1', ref: 'A1:C3', kind: 'range' } })
  docNotesStore.add(sid, path, { quote: 'Sheet1!3:5', comment: '删掉这几行', excel: { sheet: 'Sheet1', ref: '3:5', kind: 'row' } })
  const notes = docNotesStore.get(sid, path)
  assert.equal(notes.length, 2)
  assert.equal(notes[0].excel.sheet, 'Sheet1')
  assert.equal(notes[1].excel.kind, 'row')
  const text = buildDocNotesBatch(notes, { path })
  assert.equal(text.includes('【批注 1 · 文件 · D:\\ws\\预算.xlsx:Sheet1!A1:C3（本条消息里的批注请按「Annotation 1：」'), true)
  assert.equal(text.includes('【批注 2 · 文件 · D:\\ws\\预算.xlsx:Sheet1!3:5】'), true)
  assert.equal(text.includes('批注：把这里改成 0'), true)
  assert.equal(noteWhereLabel(notes[0]), '')
})

test('normalizeExcelSelection：整行/整列也接受 Name Box 的 3:5 / B:D 形态', () => {
  assert.deepEqual(normalizeExcelSelection('3:5'), { ref: '3:5', kind: 'row' })
  assert.deepEqual(normalizeExcelSelection('3:3'), { ref: '3:3', kind: 'row' })
  assert.deepEqual(normalizeExcelSelection('B:D'), { ref: 'B:D', kind: 'col' })
  assert.deepEqual(normalizeExcelSelection('b:b'), { ref: 'B:B', kind: 'col' })
  // 带行/列头标记时，整片范围仍然收成整行/整列
  assert.deepEqual(normalizeExcelSelection('A1:T3', { rowSelected: true }), { ref: '1:3', kind: 'row' })
})

test('parseDocSourceHeader / docFileNameOfHeader：Excel 选区后缀不混进路径', () => {
  const h1 = '【批注 1 · 文件 · D:\\ws\\预算.xlsx:Sheet1!A1:C3（本条消息里的批注请按「Annotation 1：」「Annotation 2：」…逐条回应；没有批注的消息不要用 Annotation 格式）】'
  assert.deepEqual(parseDocSourceHeader(h1), { path: 'D:\\ws\\预算.xlsx', line: null, page: null })
  assert.equal(docFileNameOfHeader(h1), '预算.xlsx')
  assert.deepEqual(parseDocSourceHeader('【批注 2 · 文件 · 预算.xlsx:Sheet1!3:5】'), { path: '预算.xlsx', line: null, page: null })
  assert.equal(parseDocSourceHeader("【批注 3 · 文件 · D:\\ws\\预算.xlsx:'2024 预算'!B2】").path, 'D:\\ws\\预算.xlsx')
  assert.equal(parseDocSourceHeader('【批注 4 · 文件 · D:\\ws\\预算.xlsx:B:D】').path, 'D:\\ws\\预算.xlsx')
  // 文本类预览的 :L / :p 仍然照常解析（不能被 Excel 后缀规则吃掉）
  assert.deepEqual(parseDocSourceHeader('【批注 5 · 文件 · 预算.xlsx:L12】'), { path: '预算.xlsx', line: 12, page: null })
  assert.deepEqual(parseDocSourceHeader('【批注 6 · 文件 · 批注实验文档.docx:p1】'), { path: '批注实验文档.docx', line: null, page: 1 })
})

test('isExcelPath：DSH 归为 excel 类的扩展名都要认（xlsm/xlsb/ods/numbers/csv…）', () => {
  const yes = ['a.xls', 'a.xlsx', 'a.XLSX', 'a.xlsm', 'a.xlsb', 'a.xlt', 'a.xltx', 'a.xltm', 'a.ods', 'a.ots', 'a.fods', 'a.numbers', 'a.csv', 'a.CSV', 'a.tsv', 'D:\\ws\\预算.xlsx', '报表.csv']
  for (const name of yes) assert.equal(isExcelPath(name), true, name)
  const no = ['a.docx', 'a.pdf', 'a.md', 'a.txt', 'a.py', 'a.xlsx.md', 'a.xlsx.bak', '', null, undefined]
  for (const name of no) assert.equal(isExcelPath(name), false, String(name))
})

test('位置行往返：csv/ods/带引号的 sheet 名都不污染路径', () => {
  const cases = [
    ['预算.ods:Sheet1!A1:C3', '预算.ods', '预算.ods'],
    ['D:\\ws\\数据.csv:Sheet1!3:5', 'D:\\ws\\数据.csv', '数据.csv'],
    ["D:\\ws\\预算.xlsx:'2024 预算'!B2", 'D:\\ws\\预算.xlsx', '预算.xlsx'],
    ["D:\\ws\\预算.xlsx:'It''s'!A1", 'D:\\ws\\预算.xlsx', '预算.xlsx'],
    ["D:\\ws\\预算.xlsx:'Q1!'!A1", 'D:\\ws\\预算.xlsx', '预算.xlsx'],
    ['D:\\ws\\预算.xlsx:Sheet1!A1', 'D:\\ws\\预算.xlsx', '预算.xlsx'],
    ['D:\\ws\\无后缀.xlsx', 'D:\\ws\\无后缀.xlsx', '无后缀.xlsx'],
  ]
  for (const [suffix, path, fileName] of cases) {
    const h = '【批注 1 · 文件 · ' + suffix + '】'
    assert.deepEqual(parseDocSourceHeader(h), { path, line: null, page: null }, suffix)
    assert.equal(docFileNameOfHeader(h), fileName, suffix)
    assert.equal(buildQuoteHeader({ filePath: '', excel: null }) === '', true)
  }
})

test('位置行边界：路径含「】」、sheet 名读不到、非 Excel 文件的冒号不能被误剥', () => {
  // 路径里带「】」时按最后一个「】」收尾，别把路径截断
  const h1 = '【批注 1 · 文件 · D:\\ws\\预算】2026.xlsx:Sheet1!A1】'
  assert.deepEqual(parseDocSourceHeader(h1), { path: 'D:\\ws\\预算】2026.xlsx', line: null, page: null })
  assert.equal(docFileNameOfHeader(h1), '预算】2026.xlsx')
  // 读不到 sheet 名时生成 `:!A1`，不会被当成行号/页码
  assert.equal(excelLocationOf('', 'A1'), '!A1')
  assert.equal(excelLocationOf('', '3:5'), '!3:5')
  const h2 = '【批注 2 · 文件 · D:\\ws\\预算.xlsx:!A1:C3】'
  assert.deepEqual(parseDocSourceHeader(h2), { path: 'D:\\ws\\预算.xlsx', line: null, page: null })
  assert.equal(docFileNameOfHeader(h2), '预算.xlsx')
  // 非 Excel 文件里的「名字:2024」是路径的一部分，stripExcelSourceSuffix 不能动它
  assert.equal(stripExcelSourceSuffix('D:\\ws\\文件.txt:2024'), 'D:\\ws\\文件.txt:2024')
  assert.equal(stripExcelSourceSuffix('D:\\ws\\预算.xlsx:Sheet1!A1'), 'D:\\ws\\预算.xlsx')
  assert.equal(stripExcelSourceSuffix('D:\\ws\\预算.xlsx:B:D'), 'D:\\ws\\预算.xlsx')
})

// ---------- English localization: fake optional locale service, no preference changes ----------

const EN_REPLY_INSTRUCTION = ' (Reply to each annotation in this message using "Annotation 1:", "Annotation 2:", etc.; do not use the Annotation format in messages without annotations)'

function bindTestLocale(locale) {
  const log = console.log
  console.log = () => {} // Binding a locale without slots is expected; omit apply diagnostics.
  try {
    api.apply({ get: (name) => name === 'locale' ? locale : undefined })
  } finally {
    console.log = log
  }
}

function withTestLocale(active, run) {
  const locale = { getLocale: () => ({ active }), subscribe: () => () => {} }
  bindTestLocale(locale)
  try {
    return run(locale)
  } finally {
    bindTestLocale(undefined)
  }
}

test('locale: absent optional service preserves Chinese; host locales choose translated text', () => {
  assert.equal(api.__test.localeId(), 'zh-CN')
  assert.equal(api.__test.tr('中文', 'English'), '中文')
  const unsubscribe = api.__test.subscribeLocale(() => assert.fail('No service should emit a change'))
  assert.equal(typeof unsubscribe, 'function')
  unsubscribe()
  for (const active of ['zh', 'zh-CN', 'zh-TW', 'zh-Hant-CN', 'ZH-cn']) {
    withTestLocale(active, () => {
      assert.equal(api.__test.localeId(), active)
      assert.equal(api.__test.tr('中文', 'English'), '中文', active)
    })
  }
  for (const active of ['en', 'en-US', 'en-GB', 'fr-FR']) {
    withTestLocale(active, () => {
      assert.equal(api.__test.localeId(), active)
      assert.equal(api.__test.tr('中文', 'English'), 'English', active)
    })
  }
  assert.equal(api.__test.localeId(), 'zh-CN')
})

test('locale: subscription delegates to the host and observes a language switch', () => {
  let active = 'zh-CN'
  let listener = null
  let unsubscribed = false
  let changes = 0
  const locale = {
    getLocale: () => ({ active }),
    subscribe(fn) {
      listener = fn
      return () => { unsubscribed = true; listener = null }
    },
  }
  bindTestLocale(locale)
  let unsubscribe
  try {
    const onChange = () => { changes += 1 }
    unsubscribe = api.__test.subscribeLocale(onChange)
    assert.equal(listener, onChange)
    assert.equal(api.__test.tr('批注', 'Annotate'), '批注')
    active = 'en-US'
    listener()
    assert.equal(changes, 1)
    assert.equal(api.__test.localeId(), 'en-US')
    assert.equal(api.__test.tr('批注', 'Annotate'), 'Annotate')
  } finally {
    if (unsubscribe) unsubscribe()
    bindTestLocale(undefined)
  }
  assert.equal(unsubscribed, true)
  assert.equal(listener, null)
  assert.equal(api.__test.tr('批注', 'Annotate'), '批注')
})

test('English chat: generated header, comment and reply instruction round-trip without translating content', () => {
  withTestLocale('en-US', () => {
    const quote = 'Quoted 用户 text\n\nSecond paragraph — naïve 🙂'
    const comment = 'Please keep 批注 and 文件 literally'
    const raw = renderAnnotationBlock({ turn: 34, kind: 'assistant-step', quote, comment }, 1, { instruction: true })
    assert.equal(raw, '【Annotation 1 · Turn 35 · DSH reply' + EN_REPLY_INSTRUCTION + '】\n' + quote + '\n\nComment: ' + comment)
    const parsed = parseQuoteBlock(raw)
    assert.equal(parsed.no, 1)
    assert.equal(parsed.quote, quote)
    assert.equal(parsed.comment, comment)
    assert.equal(snippetOf(raw), quote.replace(/\s+/g, ' ').trim())
    assert.equal(nextAnnotationNo(raw), 2)
    assert.equal(annotationNoOf(parsed.header), 1)
    assert.equal(roleText('user'), 'Your message')
    assert.equal(roleText('tool-call'), 'Tool call')
    assert.equal(anchorLabelOf({ turn: 0, role: 'user' }), 'Turn 1 · Your message')
    assert.equal(buildQuoteHeader({ turn: 0, role: 'user' }), '【Quote · Turn 1 · Your message】')
    assert.equal(buildQuoteHeader({}), '')
    assert.equal(noteWhereLabel({ page: 3 }), 'Page 3')
    assert.equal(noteWhereLabel({ line: 12 }), 'Line 12')
    assert.equal(noteWhereLabel({ page: 3, excel: { ref: 'A1' } }), '')
  })
})

test('Bilingual parsing: Chinese and English sent blocks work independently of the active locale', () => {
  const fixtures = [
    ['【批注 4 · 第2轮 · 你的消息（本条消息里的批注请按「Annotation 1：」「Annotation 2：」…逐条回应；没有批注的消息不要用 Annotation 格式）】\n中文 quote\n\n批注：Keep 原文', 4, '中文 quote', 'Keep 原文'],
    ['【Annotation 7 · Turn 3 · DSH reply' + EN_REPLY_INSTRUCTION + '】\nEnglish 原文\n\nComment: 用户 comment', 7, 'English 原文', '用户 comment'],
    ['【引用 · 第1轮 · 你的消息】\nLegacy 中文 quote\n\n批注:旧评语', null, 'Legacy 中文 quote', '旧评语'],
    ['【Quote · Turn 1 · Your message】\nLegacy English quote\n\nComment:legacy comment', null, 'Legacy English quote', 'legacy comment'],
  ]
  for (const active of ['zh-CN', 'en-US']) {
    withTestLocale(active, () => {
      for (const [raw, no, quote, comment] of fixtures) {
        const parsed = parseQuoteBlock(raw)
        assert.ok(parsed, active + ': ' + raw)
        assert.equal(parsed.no, no)
        assert.equal(parsed.quote, quote)
        assert.equal(parsed.comment, comment)
        assert.equal(annotationNoOf(parsed.header), no)
        assert.equal(draftHasAnnotation(raw, { quote }), true)
      }
    })
  }
})

test('Mixed-language drafts: renumbering preserves header languages and is idempotent after a locale switch', () => {
  const chinese = '【批注 8 · 第2轮 · 你的消息（本条消息里的批注请按「Annotation 1：」「Annotation 2：」…逐条回应；没有批注的消息不要用 Annotation 格式）】\n中文原文\n\n批注：中文评语'
  const english = '【Annotation 12 · Turn 4 · DSH reply' + EN_REPLY_INSTRUCTION + '】\nEnglish quote\n\nComment: English comment'
  for (const active of ['zh-CN', 'en-US']) {
    withTestLocale(active, () => {
      for (const blocks of [[chinese, english], [english, chinese]]) {
        const raw = 'User introduction 用户\n\n' + blocks.join('\n\n') + '\n\nUser ending 用户'
        assert.equal(nextAnnotationNo(raw), 13)
        const once = renumberAnnotationsInDraft(raw)
        assert.equal(renumberAnnotationsInDraft(once), once)
        assert.ok(once.startsWith('User introduction 用户\n\n'))
        assert.ok(once.endsWith('\n\nUser ending 用户'))
        assert.equal((once.match(/请按「Annotation|Reply to each annotation/g) || []).length, 1)
        if (blocks[0] === chinese) {
          assert.ok(once.includes('【批注 1 · 第2轮 · 你的消息（本条消息里的批注请按「Annotation'))
          assert.ok(once.includes('【Annotation 2 · Turn 4 · DSH reply】'))
        } else {
          assert.ok(once.includes('【Annotation 1 · Turn 4 · DSH reply' + EN_REPLY_INSTRUCTION + '】'))
          assert.ok(once.includes('【批注 2 · 第2轮 · 你的消息】'))
        }
        assert.equal(nextAnnotationNo(once), 3)
        assert.equal(stripQuoteBlocks(once), 'User introduction 用户\n\nUser ending 用户')
        const removedEnglish = removeBlockFromDraft(once, 'English quote', 'English comment')
        assert.equal(removedEnglish.includes('English quote'), false)
        assert.equal(removedEnglish.includes('Comment: English comment'), false)
        assert.ok(removedEnglish.includes('中文原文\n\n批注：中文评语'))
        assert.ok(removedEnglish.startsWith('User introduction 用户'))
        assert.ok(removedEnglish.endsWith('User ending 用户'))
        const removedChinese = removeBlockFromDraft(once, '中文原文', '中文评语')
        assert.equal(removedChinese.includes('中文原文'), false)
        assert.ok(removedChinese.includes('English quote\n\nComment: English comment'))
      }
    })
  }
})

test('English drafts: missing annotation numbers repair to the normal header format', () => {
  withTestLocale('en-US', () => {
    const missing = '【Annotation · Turn 2 · Your message】\nQuote\n\nComment: Keep me'
    const repaired = renumberAnnotationsInDraft(missing)
    assert.ok(repaired.startsWith('【Annotation 1 · Turn 2 · Your message' + EN_REPLY_INSTRUCTION + '】'))
    assert.equal(renumberAnnotationsInDraft(repaired), repaired)
  })
})

test('English drafts: orphan comments remove and commentless quotes preserve following prose', () => {
  withTestLocale('en-US', () => {
    assert.equal(removeBlockFromDraft('Comment: orphan 用户\nKeep me 原文', 'Missing quote', 'orphan 用户'), 'Keep me 原文')
    assert.equal(removeBlockFromDraft('Comment:orphan 用户\nKeep me 原文', 'Missing quote', 'orphan 用户'), 'Keep me 原文')
    const quote = 'First 用户 paragraph\n\nSecond 原文 paragraph'
    const ownText = 'This is my own 用户 sentence, not part of the quote.'
    const raw = renderAnnotationBlock({ turn: 0, role: 'user', quote }, 1) + '\n\n' + ownText
    assert.equal(stripQuoteBlocks(raw, [quote]), ownText)
    assert.equal(removeBlockFromDraft(ownText, 'Missing quote', ''), ownText)
    assert.equal(looksLikeQuoteFragment('Annotation 1 · Turn 2'), true)
    assert.equal(looksLikeQuoteFragment('Turn 3 · DSH reply'), true)
    assert.equal(looksLikeQuoteFragment('Turn 3 is incorrect'), false)
    assert.equal(looksLikeQuoteFragment('My Annotation 1 needs review'), false)
  })
})

test('Bilingual document headers: Unicode, ordinary parentheses, closing delimiters and source locations round-trip', () => {
  const path = 'notes/批注实验（预算） (draft)】2026.md'
  const quote = 'Quoted 用户 text\n\nSecond paragraph'
  const comment = 'Keep 用户 words and (ordinary parentheses)'
  const headers = []
  for (const active of ['zh-CN', 'en-US']) {
    withTestLocale(active, () => {
      const raw = buildDocNotesBatch([{ quote, comment, line: 133 }], { path })
      const header = raw.split('\n')[0]
      headers.push(header)
      assert.deepEqual(parseDocSourceHeader(header), { path, line: 133, page: null })
      assert.equal(docFileNameOfHeader(header), '批注实验（预算） (draft)】2026.md')
      const parsed = parseQuoteBlock(raw)
      assert.equal(parsed.header, header)
      assert.equal(parsed.quote, quote)
      assert.equal(parsed.comment, comment)
      if (active === 'en-US') {
        assert.equal(header, '【Annotation 1 · File · ' + path + ':L133' + EN_REPLY_INSTRUCTION + '】')
        assert.ok(raw.endsWith('\n\nComment: ' + comment))
        const later = buildDocNotesBatch([{ quote, comment, page: 4 }], { path, startNo: 3 })
        assert.ok(later.startsWith('【Annotation 3 · File · ' + path + ':p4】'))
        assert.equal(later.includes('Reply to each annotation using'), false)
      }
    })
  }
  for (const active of ['zh-CN', 'en-US']) {
    withTestLocale(active, () => {
      for (const header of headers) {
        assert.deepEqual(parseDocSourceHeader(header), { path, line: 133, page: null })
        assert.equal(docFileNameOfHeader(header), '批注实验（预算） (draft)】2026.md')
      }
    })
  }
})

test('English Excel headers: ranges, rows, columns and quoted sheet names retain the original Unicode path', () => {
  withTestLocale('en-US', () => {
    const path = 'D:\\审阅 (draft)\\预算】2026.xlsx'
    for (const [sheet, ref, kind] of [
      ['Sheet1', 'A1:C3', 'range'],
      ['2024 预算', 'B2', 'cell'],
      ["It's", '3:5', 'row'],
      ['Q1!', 'B:D', 'col'],
      ['', 'A1', 'cell'],
    ]) {
      const address = excelLocationOf(sheet, ref)
      const raw = buildDocNotesBatch([{ quote: address, comment: 'Keep 原文', excel: { sheet, ref, kind } }], { path })
      const header = raw.split('\n')[0]
      assert.equal(header, '【Annotation 1 · File · ' + path + ':' + address + EN_REPLY_INSTRUCTION + '】')
      assert.deepEqual(parseDocSourceHeader(header), { path, line: null, page: null })
      assert.equal(docFileNameOfHeader(header), '预算】2026.xlsx')
      assert.equal(parseQuoteBlock(raw).header, header)
      assert.equal(parseQuoteBlock(raw).quote, address)
      assert.equal(parseQuoteBlock(raw).comment, 'Keep 原文')
      assert.equal(docNotesStorageKey('en-session', path), 'en-session|' + path)
    }
    assert.equal(stripExcelSourceSuffix('D:\\ws\\用户 (draft).txt:2024'), 'D:\\ws\\用户 (draft).txt:2024')
  })
})

test('空评语：聊天和文件批注都保留可继续输入的评语行', () => {
  for (const active of ['zh-CN', 'en-US']) {
    withTestLocale(active, () => {
      const prefix = active === 'zh-CN' ? '批注：' : 'Comment: '
      for (const comment of [undefined, '', ' \t ']) {
        const entry = { turn: 0, kind: 'assistant-step', quote: '原文 Quote', comment }
        const chat = renderAnnotationBlock(entry, 1)
        const doc = buildDocNotesBatch([entry], { path: 'notes/review.md' })
        for (const raw of [chat, doc]) {
          assert.ok(raw.endsWith('\n\n' + prefix), raw)
          assert.equal(parseQuoteBlock(raw).quote, entry.quote)
          assert.equal(parseQuoteBlock(raw).comment, '')
          // 直接在评语行末尾输入，不需要重新打开批注浮框。
          assert.equal(parseQuoteBlock(raw + '稍后补写 Comment added later').comment, '稍后补写 Comment added later')
        }
      }
    })
  }
})

test('空评语：后续普通段落不属于原文或评语，取消批注也不丢字', () => {
  const quote = '第一段 Quote\n\n第二段 Quote'
  const followUp = '这是我的问题 My follow-up question'
  for (const active of ['zh-CN', 'en-US']) {
    withTestLocale(active, () => {
      const entry = { turn: 0, kind: 'assistant-step', quote, comment: '' }
      const chat = renderAnnotationBlock(entry, 1)
      const doc = buildDocNotesBatch([entry], { path: 'notes/review.md' })
      for (const block of [chat, doc]) {
        // 同时覆盖宿主清掉行尾空格后的草稿。
        for (const raw of [block, block.trimEnd()]) {
          const draft = raw + '\n\n' + followUp
          const parsed = parseQuoteBlock(draft)
          assert.equal(parsed.quote, quote)
          assert.equal(parsed.comment, '')
          assert.ok(parsed.rest.endsWith(followUp))
          assert.equal(snippetOf(raw), quote.replace(/\s+/g, ' '))
          assert.equal(stripQuoteBlocks(draft), followUp)
          assert.equal(removeBlockFromDraft(draft, quote, ''), followUp)
        }
      }
    })
  }
})

test('空评语：下一条批注的位置行不能被读成上一条评语', () => {
  for (const active of ['zh-CN', 'en-US']) {
    withTestLocale(active, () => {
      const entries = [
        { turn: 0, kind: 'user', quote: '原文 A', comment: '' },
        { turn: 1, kind: 'assistant-step', quote: '原文 B', comment: '评语 B' },
      ]
      const followUp = '保留用户文字 Keep this question'
      const draft = renderAnnotationSection(entries) + '\n\n' + followUp
      const first = parseQuoteBlock(draft)
      assert.equal(first.quote, entries[0].quote)
      assert.equal(first.comment, '')
      const secondHeader = first.rest.indexOf('【')
      assert.ok(secondHeader >= 0)
      const second = parseQuoteBlock(first.rest.slice(secondHeader))
      assert.equal(second.quote, entries[1].quote)
      assert.equal(second.comment, entries[1].comment)
      assert.equal(stripQuoteBlocks(draft), followUp)
    })
  }
})

test('草稿对账：插入新的聊天或文件批注时保留后来补写、修改或清空的评语', () => {
  for (const active of ['zh-CN', 'en-US']) {
    withTestLocale(active, () => {
      const prefix = active === 'zh-CN' ? '批注：' : 'Comment: '
      for (const [before, after] of [['', '后来补写 Later comment'], ['Old comment', 'Updated comment'], ['Old comment', '']]) {
        for (const added of [
          { turn: 1, kind: 'assistant-step', quote: 'New chat quote', comment: 'New comment' },
          { filePath: 'notes/review.md', quote: 'New file quote', comment: 'New comment' },
        ]) {
          const stored = { anchorKey: 'source-1', turn: 0, kind: 'user', quote: 'First paragraph\n\nSecond paragraph', comment: before }
          const own = 'Keep my follow-up 用户正文'
          const draft = renderAnnotationSection([stored]).replace(prefix + before, prefix + after) + own
          const kept = reconcileDraftAnnotations(draft, [stored])
          const ordered = sortAnnotations(kept.concat(added))
          const prose = stripQuoteBlocks(draft, ordered.map((e) => e.quote))
          const next = [prose, renderAnnotationSection(ordered)].filter((s) => s !== '').join('\n\n')
          assert.equal(parseQuoteBlock(next).comment, after)
          assert.deepEqual(kept[0], { ...stored, comment: after })
          assert.equal(stored.comment, before, '不能直接改写存储快照')
          assert.ok(next.includes(own))
          assert.ok(next.includes(added.quote))
        }
      }
    })
  }
})

test('草稿对账：重复原文的批注逐一匹配，不串评语', () => {
  for (const active of ['zh-CN', 'en-US']) {
    withTestLocale(active, () => {
      const stored = [
        { turn: 0, kind: 'user', quote: 'Repeated quote', comment: 'Old first' },
        { turn: 1, kind: 'user', quote: 'Repeated quote', comment: 'Old second' },
      ]
      const draft = renderAnnotationSection([{ ...stored[0], comment: 'Updated first' }, { ...stored[1], comment: '' }])
      const kept = reconcileDraftAnnotations(draft, stored)
      assert.deepEqual(kept.map((e) => e.comment), ['Updated first', ''])
      assert.deepEqual(stored.map((e) => e.comment), ['Old first', 'Old second'])
    })
  }
})

test('草稿对账：旧草稿无法精确拆块时保留元数据，已删除的原文不复活', () => {
  const legacy = { turn: 0, kind: 'user', quote: 'Legacy quote', comment: 'Saved comment' }
  const deleted = { turn: 1, kind: 'user', quote: 'Deleted quote', comment: 'Deleted comment' }
  const draft = '【引用 · 第1轮 · 你的消息】\nLegacy quote\n\nUnmarked legacy prose'
  assert.deepEqual(reconcileDraftAnnotations(draft, [legacy, deleted]), [legacy])
})

// 最小编辑器节点桩：运行真实 composer effect 与事件监听器，不模拟 React 或 Lexical。
function composerNode(tag, ...children) {
  if (tag === '#text') return { nodeType: 3, nodeValue: children[0], get textContent() { return this.nodeValue } }
  const classes = new Set()
  const attrs = new Map()
  const node = {
    ...fakeElement(), nodeType: 1, tagName: tag, nodeName: tag, childNodes: children, isConnected: true,
    get children() { return this.childNodes.filter((n) => n.nodeType === 1) },
    get textContent() { return this.childNodes.map((n) => n.textContent).join('') },
    get lastChild() { return this.childNodes.at(-1) || null },
    classList: {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      contains: (name) => classes.has(name),
      toggle: (name, on) => on ? classes.add(name) : classes.delete(name),
    },
    setAttribute: (name, value) => attrs.set(name, value),
    getAttribute: (name) => attrs.get(name) || null,
    removeAttribute: (name) => attrs.delete(name),
    contains(other) { return other === this || this.childNodes.some((n) => n === other || (n.contains && n.contains(other))) },
    closest(selector) {
      if (selector === '[contenteditable="true"]' && this.tagName === 'DIV') return this
      return this.parentElement ? this.parentElement.closest(selector) : null
    },
  }
  children.forEach((child, i) => {
    child.parentNode = child.parentElement = node
    child.previousSibling = children[i - 1] || null
  })
  return node
}

function withComposerLines(lines, run, services = {}) {
  const root = composerNode('DIV', ...lines)
  const saved = { querySelectorAll: document.querySelectorAll, activeElement: document.activeElement,
    addEventListener: document.addEventListener, removeEventListener: document.removeEventListener,
    getSelection: window.getSelection, log: console.log, setTimeout: globalThis.setTimeout }
  const timers = new Set()
  globalThis.setTimeout = (...args) => { const timer = saved.setTimeout(...args); timers.add(timer); return timer }
  const events = new Map()
  const effects = new Map()
  let range = null
  let dispose
  document.querySelectorAll = (selector) => selector === '[contenteditable="true"]' ? [root] : []
  document.activeElement = root
  document.addEventListener = (name, fn) => events.set(name, fn)
  document.removeEventListener = () => {}
  window.getSelection = () => range ? { rangeCount: 1, anchorNode: range.startContainer, getRangeAt: () => range } : null
  console.log = () => {}
  try {
    const slots = { register() {}, inject() {} }
    api.apply({ slots, get: (name) => name === 'slots' ? slots : services[name], effect: (fn, name) => effects.set(name, fn) })
    dispose = effects.get('dsh-quote-annotate-pro: composer quote decoration')()
    run({ root, events, press(node, offset, key = 'Backspace', beforeInput = false, endNode = node, endOffset = offset) {
      range = { startContainer: node, endContainer: endNode, startOffset: offset, endOffset,
        collapsed: node === endNode && offset === endOffset }
      let prevented = false
      events.get(beforeInput ? 'beforeinput' : 'keydown')({
        target: root, key, inputType: key === 'Backspace' ? 'deleteContentBackward' : 'deleteContentForward',
        preventDefault() { prevented = true }, stopPropagation() {},
      })
      return prevented
    } })
  } finally {
    if (dispose) dispose()
    for (const timer of timers) clearTimeout(timer)
    globalThis.setTimeout = saved.setTimeout
    document.querySelectorAll = saved.querySelectorAll
    document.activeElement = saved.activeElement
    document.addEventListener = saved.addEventListener
    document.removeEventListener = saved.removeEventListener
    window.getSelection = saved.getSelection
    console.log = saved.log
    bindTestLocale(undefined)
  }
}

const composerTextLine = (text) => composerNode('P', composerNode('#text', text))

test('输入框：插入后有独立可编辑的空段落，不必在批注里回车才能继续写', () => {
  for (const comment of ['', '已有评语']) {
    const draft = renderAnnotationSection([{ turn: 0, kind: 'user', quote: '原文', comment }])
    assert.match(draft, /[^\n]\n$/, '插入内容必须恰好留一个普通空段落')
    withComposerLines(draft.split('\n').map(composerTextLine), ({ root, press }) => {
      const tail = root.lastChild
      assert.equal(tail.textContent, '')
      assert.equal(tail.classList.contains('dshq-cmp-quote'), false)
      assert.equal(tail.classList.contains('dshq-cmp-comment'), false)
      assert.equal(press(tail.childNodes[0], 0, 'x'), false)
    })
  }
})

function cancelComposerDraft(draft, item) {
  let next
  const input = { state: { getSnapshot: () => ({ draft }) }, setDraft: (value) => { next = value } }
  const services = {
    conversation: { input: { for: () => input } },
    sessions: { binding: () => ({ ctx: {} }) },
    sidebarRight: { mounted: { getSnapshot: () => 'composer-lifecycle-test' } },
  }
  withComposerLines(draft.split('\n').map(composerTextLine), () => {
    api.__test.cancelAnnotationBlock({ ...item, left: 0, top: 0 })
  }, services)
  assert.equal(typeof next, 'string', '必须实际运行取消按钮的草稿写入路径')
  return next
}

test('输入框生命周期：连续加入批注时中间没有普通空行，底部始终只有一行', () => {
  const entries = [
    { turn: 0, kind: 'user', quote: '原文 A', comment: '' },
    { turn: 1, kind: 'assistant-step', quote: '原文 B', comment: '评语 B' },
    { filePath: 'notes/review.md', quote: '文件原文 C\n\n保留原文内部空行', comment: '' },
  ]
  for (const active of ['zh-CN', 'en-US']) {
    for (let count = 1; count <= entries.length; count++) {
      const draft = withTestLocale(active, () => renderAnnotationSection(entries.slice(0, count)))
      assert.equal(/\n\n【(?:批注|Annotation)/.test(draft), false, '批注之间不能插入普通空段落')
      assert.match(draft, /[^\n]\n$/)
      withComposerLines(draft.split('\n').map(composerTextLine), ({ root }) => {
        const ordinaryEmpty = root.children.filter((line) => line.textContent === '' && !line.classList.contains('dshq-cmp-quote'))
        assert.equal(ordinaryEmpty.length, 1, '唯一的普通空段落应在批注区末尾')
        assert.equal(ordinaryEmpty[0], root.lastChild)
      })
    }
  }
})

test('输入框生命周期：取消第一、中间、最后一条后仍能在批注外打字', () => {
  const entries = [
    { turn: 0, kind: 'user', quote: '原文 A', comment: '' },
    { turn: 1, kind: 'assistant-step', quote: '原文 B', comment: '评语 B' },
    { filePath: 'notes/review.md', quote: '文件原文 C', comment: '' },
  ]
  for (const active of ['zh-CN', 'en-US']) {
    const draft = withTestLocale(active, () => renderAnnotationSection(entries))
    for (const entry of entries) {
      const next = cancelComposerDraft(draft, entry)
      assert.equal(next.includes(entry.quote), false)
      assert.match(next, /[^\n]\n$/, '取消后必须保留恰好一个底部空段落')
      const numbers = [...next.matchAll(/^【(?:批注|Annotation) (\d+)/gm)].map((m) => Number(m[1]))
      assert.deepEqual(numbers, [1, 2])
      withComposerLines(next.split('\n').map(composerTextLine), ({ root, press }) => {
        const tail = root.lastChild
        assert.equal(tail.textContent, '')
        assert.equal(tail.classList.contains('dshq-cmp-quote'), false)
        assert.equal(tail.classList.contains('dshq-cmp-comment'), false)
        assert.equal(press(tail.childNodes[0], 0, 'x'), false)
      })
    }
    let remaining = draft
    for (const entry of entries) remaining = cancelComposerDraft(remaining, entry)
    assert.equal(remaining, '', '最后一条取消后回到原生空输入框，不残留空段落或协议')
  }
})

test('输入框生命周期：取消批注保留用户正文，旧草稿也补回可编辑尾行', () => {
  const entry = { turn: 0, kind: 'user', quote: '原文 A', comment: '' }
  const other = { turn: 1, kind: 'assistant-step', quote: '原文 B', comment: '评语 B' }
  const followUp = '用户自己的后续问题 Keep my text'
  const draft = renderAnnotationSection([entry, other]) + followUp
  const next = cancelComposerDraft(draft, entry)
  assert.ok(next.includes(followUp))
  assert.match(next, /[^\n]\n$/)
  assert.equal(cancelComposerDraft(next, other), followUp)
  const legacy = renderAnnotationSection([entry, other]).trimEnd()
  assert.match(cancelComposerDraft(legacy, entry), /[^\n]\n$/)
})

test('X 取消：原文与空评语之间有多个空行时不残留 Comment 前缀', () => {
  const quote = '要取消的原文 Quote to remove'
  const own = '保留用户正文 Keep this question'
  for (const active of ['zh-CN', 'en-US']) {
    const header = withTestLocale(active, () => buildQuoteHeader({ turn: 0, kind: 'user' }, 1))
    const prefix = active === 'zh-CN' ? '批注：' : 'Comment:'
    for (const gap of [2, 4, 8]) {
      const draft = header + '\n' + quote + '\n'.repeat(gap) + prefix + '\n' + own
      assert.equal(cancelComposerDraft(draft, { quote, comment: '' }), own, active + ': gap=' + gap)
    }
  }
})

test('X 取消：评语被编辑或清空后，旧按钮快照不能留下评语行', () => {
  const quote = '要取消的原文 Quote to remove'
  const own = '保留用户正文 Keep this question'
  for (const active of ['zh-CN', 'en-US']) {
    const header = withTestLocale(active, () => buildQuoteHeader({ turn: 0, kind: 'user' }, 1))
    const prefix = active === 'zh-CN' ? '批注：' : 'Comment:'
    for (const comment of ['', '更新后的评语 Edited comment']) {
      const draft = header + '\n' + quote + '\n\n' + prefix + comment + '\n' + own
      assert.equal(cancelComposerDraft(draft, { quote, comment: '旧评语 Stale comment' }), own)
    }
  }
})

test('X 取消：位置行与原文之间有多个空行时也完整移除批注', () => {
  const quote = '要取消的原文 Quote to remove'
  const own = '保留用户正文 Keep this question'
  for (const active of ['zh-CN', 'en-US']) {
    const header = withTestLocale(active, () => buildQuoteHeader({ turn: 0, kind: 'user' }, 1))
    const prefix = active === 'zh-CN' ? '批注：' : 'Comment:'
    const draft = header + '\n'.repeat(8) + quote + '\n\n' + prefix + '\n' + own
    assert.equal(cancelComposerDraft(draft, { quote, comment: '' }), own)
  }
})

test('X 取消：清掉目标评语行时保留下一条批注及其评语', () => {
  const quote = '要取消的原文 Quote to remove'
  const other = { turn: 1, kind: 'assistant-step', quote: '保留的原文 Keep this quote', comment: '保留评语 Keep this comment' }
  const own = '保留用户正文 Keep this question'
  for (const active of ['zh-CN', 'en-US']) {
    const header = withTestLocale(active, () => buildQuoteHeader({ turn: 0, kind: 'user' }, 1))
    const next = withTestLocale(active, () => renderAnnotationBlock(other, 2))
    const prefix = active === 'zh-CN' ? '批注：' : 'Comment:'
    for (const marker of [prefix + '\n', '']) {
      // 目标没有评语行时也不能跨过下一条位置行，误删另一条的评语。
      const draft = header + '\n' + quote + '\n'.repeat(8) + marker + next + '\n' + own
      const out = cancelComposerDraft(draft, { quote, comment: '旧评语 Stale comment' })
      assert.equal(out.includes(quote), false)
      assert.ok(out.includes(other.quote))
      assert.ok(out.includes(other.comment))
      assert.ok(out.includes(own))
      assert.equal(out.split('\n').filter((line) => /^(?:批注[:：]|Comment:)/.test(line.trim())).length, 1)
      assert.match(out, /[^\n]\n$/)
    }
  }
})

test('X 取消：没有位置行时不扩大删除范围，保留不匹配的普通 Comment 文字', () => {
  const quote = '要取消的原文 Quote to remove'
  const own = 'Comment: 这是普通用户文字，不是旧评语\nKeep my question'
  const draft = quote + '\n\n' + own
  assert.equal(cancelComposerDraft(draft, { quote, comment: '旧评语 Stale comment' }), own)
})

test('输入框：批注内软换行后的退格不能误报为删除评语前缀', () => {
  for (const prefix of ['批注：', 'Comment:']) {
    for (const beforeInput of [false, true]) {
      const continuation = composerNode('#text', '')
      const comment = composerNode('P', composerNode('#text', prefix), composerNode('BR'), continuation, composerNode('BR'))
      withComposerLines([composerTextLine('【Annotation 1 · Turn 1】'), composerTextLine('原文'), composerTextLine(''), comment], ({ press }) => {
        assert.equal(press(continuation, 0, 'Backspace', beforeInput), false)
        assert.equal(press(comment, 2, 'Backspace', beforeInput), false) // 空行光标也可能落在 <p> 的子节点间。
        assert.equal(press(comment.childNodes[0], prefix.length, 'Backspace', beforeInput), true)
      })
    }
  }
})

test('输入框：评语后的额外空段落可退格，不能跳过空行误判为结构删除', () => {
  for (const beforeInput of [false, true]) {
    const empty = composerTextLine('')
    withComposerLines([composerTextLine('【Annotation 1 · Turn 1】'), composerTextLine('原文'), composerTextLine('Comment: note'), empty, composerTextLine('')], ({ press }) => {
      assert.equal(press(empty.childNodes[0], 0, 'Backspace', beforeInput), false)
    })
    const blank = composerTextLine('')
    withComposerLines([composerTextLine('【Annotation 1 · Turn 1】'), composerTextLine(''), blank], ({ press }) => {
      assert.equal(press(blank.childNodes[0], 0, 'Backspace', beforeInput), false)
    })
  }
})

test('输入框：删除引用与评语之间的空段落后仍保留批注装饰', () => {
  for (const prefix of ['批注：', 'Comment:']) {
    for (const beforeInput of [false, true]) {
      const quote = composerTextLine('Quoted text')
      const gap = composerTextLine('')
      const comment = composerTextLine(prefix + ' editable')
      withComposerLines([composerTextLine('【Annotation 1 · Turn 1】'), quote, gap, comment, composerTextLine('')], ({ root, events, press }) => {
        assert.equal(quote.classList.contains('dshq-cmp-quote'), true)
        assert.equal(press(quote.childNodes[0], quote.textContent.length, 'Delete', beforeInput), false)
        // 模拟原生 Delete 移除空段落，再运行插件实际注册的重装饰回调。
        root.childNodes.splice(2, 1)
        root.childNodes.forEach((node, i) => { node.previousSibling = root.childNodes[i - 1] || null })
        gap.parentNode = gap.parentElement = null
        events.get('selectionchange')()
        assert.equal(quote.classList.contains('dshq-cmp-quote'), true)
        assert.equal(comment.classList.contains('dshq-cmp-comment'), true)
        assert.equal(comment.classList.contains('dshq-cmp-orphan'), false)
        assert.equal(press(quote.childNodes[0], quote.textContent.length, 'Delete', beforeInput), true)
      })
    }
  }
})

test('输入框：选中末尾段落分隔再删除也不能丢掉输入行', () => {
  for (const prefix of ['批注：', 'Comment:']) {
    for (const beforeInput of [false, true]) {
      const comment = composerTextLine(prefix + ' editable')
      const tail = composerNode('P', composerNode('BR'))
      withComposerLines([composerTextLine('【Annotation 1 · Turn 1】'), composerTextLine('Quote'), composerTextLine(''), comment, tail], ({ press }) => {
        for (const key of ['Backspace', 'Delete']) {
          assert.equal(press(comment.childNodes[0], comment.textContent.length, key, beforeInput, tail, 0), true)
          assert.equal(press(comment.childNodes[0], prefix.length + 1, key, beforeInput, comment.childNodes[0], comment.textContent.length), false)
        }
      })
    }
  }
})

test('输入框：末尾输入行不能被 Backspace 或 Delete 并进最后一条批注', () => {
  for (const prefix of ['批注：', 'Comment:']) {
    for (const beforeInput of [false, true]) {
      for (const placeholder of [false, true]) {
        const comment = composerTextLine(prefix + ' editable')
        const tail = placeholder ? composerNode('P', composerNode('BR')) : composerTextLine('')
        withComposerLines([composerTextLine('【Annotation 1 · Turn 1】'), composerTextLine('原文'), composerTextLine(''), comment, tail], ({ press }) => {
          assert.equal(press(tail, 0, 'Backspace', beforeInput), true)
          assert.equal(press(comment.childNodes[0], comment.textContent.length, 'Delete', beforeInput), true)
          assert.equal(press(tail, 0, 'x'), false, '保留的尾行仍可打字')
          assert.equal(press(comment.childNodes[0], comment.textContent.length, 'Backspace', beforeInput), false, '评语正文仍可编辑')
        })
      }
    }
  }
})

test('输入框：非尾行的普通正文和额外空行仍可正常退格', () => {
  for (const beforeInput of [false, true]) {
    const extra = composerTextLine('')
    const tail = composerTextLine('')
    withComposerLines([composerTextLine('【Annotation 1 · Turn 1】'), composerTextLine('原文'), composerTextLine('Comment: note'), extra, tail], ({ press }) => {
      assert.equal(press(tail, 0, 'Backspace', beforeInput), false, '两个空段落可合并为一个')
    })
    const own = composerTextLine('My follow-up')
    const afterOwn = composerTextLine('')
    withComposerLines([composerTextLine('【Annotation 1 · Turn 1】'), composerTextLine('原文'), composerTextLine('Comment: note'), own, afterOwn], ({ press }) => {
      assert.equal(press(own.childNodes[0], own.textContent.length, 'Backspace', beforeInput), false)
      assert.equal(press(afterOwn, 0, 'Backspace', beforeInput), false, '普通正文后不需要额外保护空行')
    })
    const empty = composerNode('P', composerNode('BR'))
    withComposerLines([empty], ({ press }) => {
      assert.equal(press(empty, 0, 'Backspace', beforeInput), false, '无批注时保持原生行为')
    })
  }
})

test('输入框：DOM 拆分文本节点后按整行坐标保护前缀，正常文字仍可删除', () => {
  const text = composerNode('#text', 'editable')
  const line = composerNode('P', composerNode('SPAN', composerNode('#text', 'Comment: ')), composerNode('SPAN', text))
  withComposerLines([composerTextLine('【Annotation 1 · Turn 1】'), composerTextLine('原文'), line], ({ press }) => {
    assert.equal(press(text, 0), false)
    assert.equal(press(text, 0, 'Backspace', true), false)
    assert.equal(press(line.childNodes[0].childNodes[0], 8), true)
  })
})

test('输入框：Delete 可删软换行，但仍保护带占位 br 的行末结构', () => {
  for (const beforeInput of [false, true]) {
    const first = composerNode('#text', 'A')
    const last = composerNode('#text', 'B')
    const quote = composerNode('P', first, composerNode('BR'), last, composerNode('BR'))
    const empty = composerNode('P', composerNode('BR'))
    withComposerLines([composerTextLine('【Annotation 1 · Turn 1】'), quote, composerTextLine('Comment: note'), empty, composerTextLine('【Annotation 2 · Turn 2】')], ({ press }) => {
      assert.equal(press(first, 1, 'Delete', beforeInput), false)
      assert.equal(press(last, 1, 'Delete', beforeInput), true)
      assert.equal(press(empty, 0, 'Backspace', beforeInput), false)
      assert.equal(press(empty, 0, 'Delete', beforeInput), true)
    })
  }
})

test('输入框：仍保护位置行以及原文与评语之间的真实结构边界', () => {
  const header = composerTextLine('【Annotation 1 · Turn 1】')
  const quote = composerTextLine('原文')
  const comment = composerTextLine('Comment: note')
  withComposerLines([header, quote, comment], ({ press }) => {
    assert.equal(press(header.childNodes[0], 3), true)
    assert.equal(press(quote.childNodes[0], 0), true)
    assert.equal(press(quote.childNodes[0], 2, 'Delete'), true)
    assert.equal(press(comment.childNodes[0], 0), true)
  })
})

// Run the real selection listener and toolbar in an isolated minimal DOM.
function selectionElement(attrs = {}, ...children) {
  const matches = (node, selector) => selector.split(',').some((part) => {
    const attr = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(part.trim())
    return attr && Object.hasOwn(node.attrs, attr[1]) && (attr[2] === undefined || node.attrs[attr[1]] === attr[2])
  })
  const node = {
    nodeType: 1, attrs, children, parentElement: null,
    getAttribute(name) { return this.attrs[name] ?? null },
    closest(selector) {
      for (let el = this; el; el = el.parentElement) if (matches(el, selector)) return el
      return null
    },
    querySelector(selector) {
      for (const child of this.children) {
        if (child.nodeType !== 1) continue
        if (matches(child, selector)) return child
        const found = child.querySelector(selector)
        if (found) return found
      }
      return null
    },
  }
  for (const child of children) child.parentElement = node
  return node
}

function selectionFixture({ previewOpen = true, previewEditable = false, composerEditable = true } = {}) {
  const textNode = () => ({ nodeType: 3, parentElement: null })
  const message = textNode()
  const own = textNode()
  const quote = textNode()
  const comment = textNode()
  const preview = textNode()
  const row = selectionElement({ 'data-chat-anchor-key': 'reply-1', 'data-chat-turn': '0', 'data-chat-flow-kind': 'assistant-step' }, message)
  const composer = selectionElement({ 'data-composer-input': 'true', contenteditable: String(composerEditable) },
    selectionElement({}, own), selectionElement({}, selectionElement({}, quote)), selectionElement({}, comment))
  const documentRoot = selectionElement({ 'data-textpreview-url': 'dsh-resource://absolute/review.md' },
    selectionElement(previewEditable ? { contenteditable: 'true' } : {}, preview))
  // 宿主聊天流里的"过程行"（thinking / tool call 之类）：有 flow-kind 标记，但没有批注锚点键
  const processText = textNode()
  // 同一条过程行里内嵌一块可编辑预览（contenteditable）：选区也不算会话页，图标不能跑到可编辑区上
  const inlineText = textNode()
  const processRow = selectionElement({ 'data-chat-flow-kind': 'turn-process' }, processText,
    selectionElement({ 'data-textpreview-url': 'dsh-resource://absolute/nested.md', contenteditable: 'true' }, inlineText))
  // 只有批注锚点键、没有 flow-kind 的行（宿主两种标记不保证同时给）：也算会话页
  const legacyText = textNode()
  const legacyRow = selectionElement({ 'data-chat-anchor-key': 'legacy-1' }, legacyText)
  // 聊天流与预览之外的杂项选区（侧栏空白、页面其它角落）：不算会话页
  const strayText = textNode()
  const app = selectionElement({}, row, processRow, legacyRow, strayText, composer, ...(previewOpen ? [documentRoot] : []))
  const body = selectionElement({}, app)
  const events = new Map()
  const effects = new Map()
  const components = new Map()
  const frames = new Map()
  const timers = new Map()
  let sequence = 0
  let currentSelection = null
  let captured
  const document = {
    body,
    addEventListener: (name, fn) => events.set(name, fn),
    removeEventListener: (name) => events.delete(name),
  }
  const window = {
    __ModuleLoader__: { load: (spec) => { captured = spec } },
    getSelection: () => currentSelection,
    addEventListener() {}, removeEventListener() {}, innerWidth: 1280, innerHeight: 800,
  }
  runInNewContext(SOURCE, {
    window, document, console: { log() {} },
    setTimeout(fn) { const id = ++sequence; timers.set(id, fn); return id },
    clearTimeout: (id) => timers.delete(id),
    requestAnimationFrame(fn) { const id = ++sequence; frames.set(id, fn); return id },
    cancelAnimationFrame: (id) => frames.delete(id),
  })
  const React = {
    // 真 React 会把 getSnapshot() 的结果交回组件；桩也必须返回，否则组件读到 undefined
    useSyncExternalStore(_subscribe, getSnapshot) { return typeof getSnapshot === 'function' ? getSnapshot() : undefined }, useEffect() {}, useState: () => [0, () => {}],
    useLayoutEffect() {}, useRef: () => ({ current: null }),
    useCallback: (fn) => fn, useMemo: (fn) => fn(),
    createElement: (type, props, ...children) => ({ type, props, children }),
  }
  const api = captured.factory(() => React)
  const slots = {
    inject: (_name, register) => register(),
    register: (options, component) => components.set(options.id, component),
  }
  api.apply({
    get: (name) => name === 'slots' ? slots : undefined,
    effect: (fn, name) => effects.set(name, fn),
  })
  const dispose = effects.get('dsh-quote-annotate-pro: global listeners')()
  const toolbar = () => components.get('quote-pro-selection-toolbar')({})
  return {
    message, own, quote, comment, preview, composer, app, processText, processRow, inlineText, legacyText, strayText,
    toolbar, dispose,
    // 「并入宿主原生划词浮窗」那颗开关（默认关），以及原生条目 / 快捷回复条目
    // 气泡上那三枚快捷回复图标（默认 ✅ ❓ ❌）
    quickReplies: () => api.__test.quickRepliesSnapshot(),
    setQuickReplyIcon: (i, v) => api.__test.setQuickReplyIcon(i, v),
    setQuickReplyText: (i, v) => api.__test.setQuickReplyText(i, v),
    setQuickReplySend: (i, v) => api.__test.setQuickReplySend(i, v),
    // 「只在会话页显示这三枚图标」那颗开关（默认开）
    quickScope: () => api.__test.quickScopeSnapshot(),
    setQuickScope: (on) => api.__test.setQuickScopeChatOnly(on),
    draft: () => null,
    select(start, end = start, commonAncestor = start.parentElement, backward = false) {
      const range = {
        startContainer: start, endContainer: end, commonAncestorContainer: commonAncestor,
        getBoundingClientRect: () => ({ left: 100, top: 100, right: 200, bottom: 120, width: 100, height: 20 }),
      }
      currentSelection = {
        rangeCount: 1, isCollapsed: false, anchorNode: backward ? end : start,
        toString: () => 'Selected text', getRangeAt: () => range,
      }
      events.get('selectionchange')()
      for (const [id, fn] of frames) { frames.delete(id); fn() }
      return toolbar()
    },
    editorItem: () => api.__test.editorStore.item,
  }
}

test('chat selections still offer annotations with a preview open or closed', () => {
  for (const previewOpen of [false, true]) {
    const f = selectionFixture({ previewOpen })
    try {
      assert.equal(f.select(f.message).props.className, 'dshq-toolbar')
    } finally { f.dispose() }
  }
})

test('composer prose, inserted quotes and comments do not offer annotations', () => {
  for (const previewOpen of [false, true]) {
    const f = selectionFixture({ previewOpen })
    try {
      for (const node of [f.own, f.quote, f.comment]) {
        assert.equal(f.select(node), null)
      }
      assert.equal(f.select(f.own, f.comment, f.composer), null, 'multi-paragraph selection')
    } finally { f.dispose() }
  }
})

test('entering the composer immediately hides the previous chat toolbar', () => {
  const f = selectionFixture()
  try {
    assert.ok(f.select(f.message))
    assert.equal(f.select(f.own), null, 'do not leave a stale toolbar until the hide timer runs')
    assert.ok(f.select(f.message), 'chat annotations remain available afterward')
  } finally { f.dispose() }
})

test('selections spanning the composer boundary are ignored in either direction', () => {
  const f = selectionFixture()
  try {
    for (const backward of [false, true]) {
      assert.equal(f.select(f.message, f.own, f.app, backward), null, 'range ends in composer')
      assert.equal(f.select(f.own, f.preview, f.app, backward), null, 'range starts in composer')
    }
  } finally { f.dispose() }
})

test('the composer marker also excludes selections while the editor is disabled', () => {
  const f = selectionFixture({ composerEditable: false })
  try {
    assert.equal(f.select(f.own), null)
  } finally { f.dispose() }
})

test('read-only and editable document previews still offer annotations', () => {
  for (const previewEditable of [false, true]) {
    const f = selectionFixture({ previewEditable })
    try {
      assert.equal(f.select(f.preview).props.className, 'dshq-toolbar')
    } finally { f.dispose() }
  }
})

// 只看注册：slots.inject / slots.register 的入参，不渲染任何组件
function pillRegistrationFixture({ hasSlot = true, localeActive = 'zh-CN' } = {}) {
  const components = new Map()
  const registrations = []
  const injected = []
  let spec
  runInNewContext(SOURCE, {
    window: { __ModuleLoader__: { load: (value) => { spec = value } }, getSelection: () => null, innerWidth: 1280, innerHeight: 800 },
    document: { body: {}, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {} },
    console: { log() {}, error() {} }, setTimeout: () => 0, clearTimeout() {},
  })
  const React = {
    // 真 React 会把 getSnapshot() 的结果交回组件；桩也必须返回，否则组件读到 undefined
    useSyncExternalStore(_subscribe, getSnapshot) { return typeof getSnapshot === 'function' ? getSnapshot() : undefined }, useEffect() {}, useState: () => [0, () => {}],
    useLayoutEffect() {}, useRef: () => ({ current: null }),
    useCallback: (fn) => fn, useMemo: (fn) => fn(),
    createElement: (type, props, ...children) => ({ type, props, children }),
  }
  const api = spec.factory(() => React)
  const slots = {
    // 老宿主没这个槽：inject 的 cb 从不触发
    inject: (name, register) => { injected.push(name); return hasSlot || name !== 'conversation.chat.selection-actions' ? register() : undefined },
    register: (options, component) => { registrations.push(options); components.set(options.id, component) },
  }
  api.apply({
    get: (name) => name === 'slots' ? slots
      : name === 'locale' ? { getLocale: () => ({ active: localeActive }), subscribe: () => () => {} }
      : undefined,
    effect() {},
  })
  return { api, components, registrations, injected }
}

test('撤销「并入宿主原生划词浮窗」：不 inject 选区子槽、不注册任何原生条目，源码里也不留残骸', () => {
  const zh = pillRegistrationFixture({ localeActive: 'zh-CN' })
  assert.equal(zh.injected.includes('conversation.chat.selection-actions'), false,
    '不该再 inject 宿主的选区子槽，实际 inject 了：' + zh.injected.join(','))
  assert.ok(zh.registrations.every((item) => item.name !== 'conversation.chat.selection-actions'), '不该有任何挂在选区子槽上的条目')
  const ids = [...zh.components.keys()]
  assert.ok(ids.every((id) => id !== 'quote-pro-annotate' && !String(id).startsWith('quote-pro-quick')),
    '原生浮窗里那颗「批注」和 4 条快捷回复条目都不该存在：' + ids.join(','))
  // 撤销不能顺手把自家的东西弄丢
  assert.ok(zh.injected.includes('shell.overlay'), 'shell.overlay 照旧 inject')
  assert.ok(ids.includes('quote-pro-selection-toolbar'), '自有气泡照旧注册在 shell.overlay 上')
  // 老宿主本来就没这个槽：结果一致（本来就不该出现条目）
  const legacy = pillRegistrationFixture({ hasSlot: false, localeActive: 'en-US' })
  assert.equal(legacy.injected.includes('conversation.chat.selection-actions'), false)
  // 源码级残留检查：这几样一旦复活，说明"并入原生浮窗"那套又回来了
  for (const gone of ['pill:annotate', 'pill:merge', 'pillMerge', 'selection-actions', 'nativePillMounted',
    'ownToolbarYieldsToNativePill', 'QUICK_REPLY_ENTRIES', 'quickReplyPill', 'dshq-pill-annotate', 'SelectionPillAnnotate',
    'setPillMerge', 'subscribePillMerge', 'quote-pro-annotate', 'quote-pro-quick-', 'this.chat =', 'chat: !!anchorKey']) {
    assert.equal(SOURCE.includes(gone), false, '撤销残留：源码里还能看到 ' + gone)
  }
})

/** 从渲染出来的气泡里按顺序捞出那几枚快捷回复图标按钮 */
function quickNodes(node, out = []) {
  if (Array.isArray(node)) { for (const child of node) quickNodes(child, out); return out }
  if (!node || typeof node !== 'object') return out
  if (node.props && String(node.props.className || '').split(' ').includes('dshq-quick')) out.push(node)
  quickNodes(node.children, out)
  return out
}

test('自有气泡里的快捷回复：只有图标没有文字，文字走 aria-label / title；文字清空那枚不画、图标空回落默认', () => {
  const f = selectionFixture()
  try {
    const bubble = f.select(f.message)
    assert.equal(bubble.props.className, 'dshq-toolbar', '聊天选区照旧摆自己的气泡（不再让位给宿主浮窗）')
    assert.equal(f.select(f.preview).props.className, 'dshq-toolbar', '文档预览也照旧')
    let quick = quickNodes(bubble)
    assert.deepEqual(quick.map((n) => n.children.join('')), ['✅', '❓', '❌'], '三枚按钮上只有图标')
    assert.deepEqual(quick.map((n) => n.props['aria-label']), ['批准', '这是什么？', '这里不对，请修正'], '读屏念出来的是要说的话')
    assert.deepEqual(quick.map((n) => n.props.title), ['批准：只填进输入框', '这是什么？：只填进输入框', '这里不对，请修正：只填进输入框'], '悬停说明默认只填输入框')
    assert.ok(quick.every((n) => n.props.type === 'button'), '是按钮（在表单里也不能触发提交）')
    assert.ok(quick.every((n) => String(n.props.className).split(' ').includes('dshq-quick')), '类名一致，样式才吃得到')
    assert.ok(quick.every((n) => typeof n.props.onMouseDown === 'function'), '按下先 preventDefault，否则选区被抢、读不到原文')
    // 顺序：选中预览 → 「批注」 → 三枚快捷回复 → ✕（✕ 放最后，样式与热区不变）
    const kids = bubble.children
    assert.equal(kids[0].type, 'span', '第 1 项是选中文字预览')
    assert.ok(String(kids[1].props.className).includes('dshq-bubble-cta'), '第 2 颗是「批注」')
    assert.equal(quickNodes(kids.slice(0, 2)).length, 0, '「批注」之前不画快捷回复')
    assert.equal(kids[2].children.join(''), '✅', '第 3 颗起是快捷回复图标')
    assert.equal(quickNodes(kids.slice(2, kids.length - 1)).length, 3, '三枚图标排在「批注」之后')
    assert.equal(kids[kids.length - 1].children.join(''), '✕', '✕ 排在最后')
    assert.ok(String(kids[kids.length - 1].props.className).includes('dshq-close'), '✕ 还是原来那颗（样式热区没被顺手改）')
    assert.equal(typeof kids[kids.length - 1].props.onClick, 'function', '✕ 仍可点')
    // 文字清空 → 这枚整个不出现（连按钮都不留，也不留占位）
    f.setQuickReplyText(1, '')
    quick = quickNodes(f.select(f.message))
    assert.deepEqual(quick.map((n) => n.children.join('')), ['✅', '❌'], '中间那枚文字清空后整枚消失')
    // 图标留空 → 回落该位默认图标，不能出现一颗空按钮
    f.setQuickReplyText(1, '继续')
    f.setQuickReplyIcon(0, '   ')
    assert.deepEqual(quickNodes(f.select(f.message)).map((n) => n.children.join('')), ['✅', '❓', '❌'], '图标空了用默认图标兜底')
    // 图标按码点截到 4 个：👍🏽（基码 + 肤色修饰符）占 2 个码点，所以 5 枚被截成 2 枚，且不会切出半个码点
    f.setQuickReplyIcon(0, '👍🏽👍🏽👍🏽👍🏽👍🏽')
    const icon = quickNodes(f.select(f.message))[0].children.join('')
    assert.equal(icon, '👍🏽👍🏽', '按码点截 4 个：' + JSON.stringify(icon))
    assert.equal(Array.from(icon).length, 4, '上限是 4 个码点，不是 4 个 UTF-16 单元')
    const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/
    assert.equal(loneSurrogate.test(icon), false, '截断不能切出孤立代理项（半个码点）')
    // 截断点落在 emoji 中间时也只按码点走：a👍🏽b👍🏽 → 前 4 个码点 = a👍🏽b
    f.setQuickReplyIcon(0, 'a👍🏽b👍🏽')
    const icon2 = quickNodes(f.select(f.message))[0].children.join('')
    assert.equal(icon2, 'a👍🏽b', '码点截断：' + JSON.stringify(icon2))
    assert.equal(loneSurrogate.test(icon2), false, '这一刀同样不能切坏码点')
    // 勾上「直接发送」→ 类名多一圈描边，读屏与悬停都说会直接发
    f.setQuickReplySend(2, true)
    quick = quickNodes(f.select(f.message))
    assert.ok(String(quick[2].props.className).includes('dshq-quick-send-now'), '勾上后视觉上看得出来')
    assert.equal(quick[2].props['aria-label'], '这里不对，请修正（直接发送）')
    assert.equal(quick[2].props.title, '这里不对，请修正：点一下直接发送')
    assert.equal(String(quick[1].props.className).includes('dshq-quick-send-now'), false, '没勾上的不会被带上下')
  } finally { f.dispose() }
})

test('选区来源：聊天与文档预览都照常出气泡，输入框里选文字不出气泡', () => {
  for (const previewOpen of [false, true]) {
    const f = selectionFixture({ previewOpen })
    try {
      assert.equal(f.select(f.message).props.className, 'dshq-toolbar', '聊天消息选区照常摆自有工具条')
      assert.equal(f.select(f.preview).props.className, 'dshq-toolbar', '文档预览照常')
      assert.equal(f.select(f.own), null, '输入框选区仍然不摆')
    } finally { f.dispose() }
  }
})

// Exercise the registered components and their real event handlers without a browser.
function annotationInsertionFixture({ bindingAvailable = true, failWrite = false, noSubmit = false, submitThrows = false } = {}) {
  const components = new Map()
  const states = new Map()
  const calls = []
  const setDraftArgs = []
  const submitArgs = []
  const fixtureOccurrences = []
  const sessionId = 'annotation-session'
  const sessionCtx = {}
  const path = '/notes/review.md'
  const rect = { left: 100, top: 100, right: 700, bottom: 600, width: 600, height: 500 }
  let draft = 'Keep my draft'
  let hooks
  let cursor
  let spec
  const document = { body: {}, querySelectorAll: () => [] }
  runInNewContext(SOURCE, {
    window: {
      __ModuleLoader__: { load: (value) => { spec = value } },
      getSelection: () => null, innerWidth: 1280, innerHeight: 800,
    },
    document, console: { log() {}, error() {} }, setTimeout: () => 0, clearTimeout() {},
  })
  const React = {
    // 真 React 会把 getSnapshot() 的结果交回组件；桩也必须返回，否则组件读到 undefined
    useSyncExternalStore(_subscribe, getSnapshot) { return typeof getSnapshot === 'function' ? getSnapshot() : undefined }, useEffect() {}, useMemo: (fn) => fn(),
    // 气泡（SelectionToolbar）会排一条"量完真实尺寸再摆一次"的 layout effect；桩里跳过即可（不测摆位）
    useLayoutEffect() {},
    useRef: (current) => ({ current }),
    useState(initial) {
      const index = cursor++
      if (!(index in hooks)) hooks[index] = initial
      const state = hooks
      return [state[index], (value) => { state[index] = typeof value === 'function' ? value(state[index]) : value }]
    },
    createElement: (type, props, ...children) => ({ type, props, children }),
  }
  const api = spec.factory(() => React)
  const render = (id, props = {}) => {
    if (!states.has(id)) states.set(id, [])
    hooks = states.get(id)
    cursor = 0
    return components.get(id)(props)
  }
  const input = {
    state: { getSnapshot: () => ({ draft, occurrences: fixtureOccurrences }) },
    setDraft(value) {
      if (failWrite) throw new Error('write refused')
      setDraftArgs.push(value)
      draft = typeof value === 'string' ? value : String((value && value.text) || '')
      calls.push('setDraft')
    },
    focus() {
      assert.ok(render('quote-pro-annotation-editor').props.className.includes('hidden'), 'close the annotation editor before focusing')
      calls.push('focus')
    },
    // 宿主输入框的发送口：SessionInput.submit(mode?, source?)。记下调用当时的草稿，才能核对"发出去的到底是哪段文字"
    submit(mode, source) {
      // 先记下"试过一次"，再决定抛不抛：才测得出"只试一次、不循环重发"
      calls.push('submit')
      if (submitThrows) throw new Error('host refused')
      submitArgs.push({ draft, mode, source })
    },
  }
  const slots = {
    inject: (_name, register) => register(),
    register: (options, component) => components.set(options.id, component),
  }
  const services = {
    slots,
    locale: { getLocale: () => ({ active: 'en-US' }) },
    sessions: { binding: (id) => {
      assert.equal(id, sessionId)
      return bindingAvailable ? { ctx: sessionCtx } : undefined
    } },
    conversation: { input: { for: (ctx) => {
      assert.equal(ctx, sessionCtx)
      // 老宿主没这个发送口：只给填草稿的能力
      if (noSubmit) { const { submit, ...rest } = input; return rest }
      return input
    } } },
  }
  api.apply({ get: (name) => services[name], effect() {} })
  const find = (tree, className) => {
    if (Array.isArray(tree)) return tree.map((child) => find(child, className)).find(Boolean)
    if (!tree || typeof tree !== 'object') return undefined
    if (tree.props && (tree.props.className || '').split(' ').includes(className)) return tree
    return find(tree.children, className)
  }
  // 同一个类名可能有多枚（三枚快捷回复图标），要一次全捞
  const findAll = (tree, className, out = []) => {
    if (Array.isArray(tree)) { for (const child of tree) findAll(child, className, out); return out }
    if (!tree || typeof tree !== 'object') return out
    if (tree.props && (tree.props.className || '').split(' ').includes(className)) out.push(tree)
    findAll(tree.children, className, out)
    return out
  }
    return {
      calls, input, render, find, findAll, draft: () => draft, setDraftArgs, submitArgs,
      // 会话作用域探针：把 sessionId 回填给插件（快捷回复那条需要它来定位输入框）
    probeSession() { return render('quote-pro-session-probe', { sessionId }) },
    // 选区解析结果（轮次 / 角色 / 锚点）：快捷回复那颗的引用块位置信息就来自这里
    showSel(info) { api.__test.selectionStore.show(info) },
    selStore: api.__test.selectionStore,
    // 屏上那条气泡还在不在（发送失败时不该清选区）
    selVisible: () => api.__test.selectionStore.visible === true,
    // 反馈提示（"没能直接发送…""已填好引用…"这类可读文案）
    toast: () => api.__test.toastStore,
    rect,
    setDraft(text) { draft = text },
      // 自有气泡（选区工具条）本体，以及上面那三枚快捷回复图标（index 0..2）
      bubble() { return render('quote-pro-selection-toolbar', {}) },
      quickButtons() { return findAll(render('quote-pro-selection-toolbar', {}), 'dshq-quick') },
    quickReplies: () => api.__test.quickRepliesSnapshot(),
    quickRaw: () => api.__test.quickReplyRawSnapshot(),
    setQuickReplyIcon: (i, v) => api.__test.setQuickReplyIcon(i, v),
    setQuickReplyText: (i, v) => api.__test.setQuickReplyText(i, v),
    setQuickReplySend: (i, v) => api.__test.setQuickReplySend(i, v),
    editorOpen: () => !!api.__test.editorStore.item,
    docNotes: (p) => api.__test.docNotesStore.get(sessionId, p),
    addOccurrence(offset, length, payload = {}) {
      fixtureOccurrences.push({ occurrenceId: 'occ' + fixtureOccurrences.length, offset, length, ...payload })
    },
    openChat(comment = '') {
      const chat = { nodes: new Map([['reply', {
        kind: 'assistant-step', anchorSeq: 1,
        data: { turn: 0, blocks: [{ kind: 'text', text: 'Selected reply' }] },
      }]]) }
      const actions = render('quote-turn-actions', { sessionId, turn: { turn: 0 }, useChat: (select) => select(chat) })
      find(actions, 'dshq-btn').props.onClick({ currentTarget: { getBoundingClientRect: () => rect } })
      const editor = render('quote-pro-annotation-editor')
      find(editor, 'dshq-editor-input').props.onChange({ target: { value: comment } })
      return render('quote-pro-annotation-editor')
    },
    fileNotes() {
      const root = { parentElement: document.body, getBoundingClientRect: () => rect,
        querySelector: (selector) => selector === '[data-textpreview-path]' ? { textContent: path } : null }
      api.__test.docProbes.add({ path, sessionId, node: { isConnected: true, parentElement: root } })
      api.__test.docNotesStore.add(sessionId, path, { quote: 'Selected document text', comment: 'Review this' })
      return { bar: render('quote-pro-doc-notes-bar'), notes: () => api.__test.docNotesStore.get(sessionId, path) }
    },
  }
}

for (const gesture of ['click', 'Enter']) {
  for (const comment of ['', 'My comment']) {
    test('chat insertion focuses the composer after ' + gesture + (comment ? ' with a comment' : ' without a comment'), () => {
      const f = annotationInsertionFixture()
      const editor = f.openChat(comment)
      assert.deepEqual(f.calls, [], 'opening the annotation editor does not focus the composer')
      if (gesture === 'click') {
        f.find(editor, 'dshq-primary').props.onClick()
      } else {
        f.find(editor, 'dshq-editor-input').props.onKeyDown({
          key: 'Enter', preventDefault: () => f.calls.push('preventDefault'),
          stopPropagation: () => f.calls.push('stopPropagation'),
        })
      }
      assert.deepEqual(f.calls, gesture === 'click' ? ['setDraft', 'focus'] : ['preventDefault', 'stopPropagation', 'setDraft', 'focus'])
      assert.ok(f.draft().startsWith('Keep my draft\n\n'))
      assert.ok(f.draft().includes('Selected reply'))
      if (comment) assert.ok(f.draft().includes('Comment: ' + comment))
    })
  }
}

test('chat insertion does not focus on cancel, unavailable binding, or failed draft write', () => {
  for (const options of [{}, { bindingAvailable: false }, { failWrite: true }]) {
    const f = annotationInsertionFixture(options)
    const editor = f.openChat()
    if (!Object.keys(options).length) f.find(editor, 'dshq-editor-input').props.onKeyDown({ key: 'Escape' })
    else f.find(editor, 'dshq-primary').props.onClick()
    assert.deepEqual(f.calls, [])
    assert.equal(f.draft(), 'Keep my draft')
  }
})

test('document Send all focuses the composer after writing and clearing notes, without submitting', () => {
  const f = annotationInsertionFixture()
  const { bar, notes } = f.fileNotes()
  const focus = f.input.focus
  f.input.focus = () => { assert.equal(notes().length, 0, 'clear notes before focusing'); focus() }
  assert.deepEqual(f.calls, [], 'collecting notes does not focus the composer')
  f.find(bar, 'dshq-doc-bar-send').props.onClick()
  assert.deepEqual(f.calls, ['setDraft', 'focus'])
  assert.equal(notes().length, 0)
  assert.ok(f.draft().startsWith('Keep my draft\n\n'))
  assert.ok(f.draft().includes('Selected document text'))
})

test('document Send all preserves notes and focus when insertion fails', () => {
  for (const options of [{ bindingAvailable: false }, { failWrite: true }]) {
    const f = annotationInsertionFixture(options)
    const { bar, notes } = f.fileNotes()
    f.find(bar, 'dshq-doc-bar-send').props.onClick()
    assert.deepEqual(f.calls, [])
    assert.equal(notes().length, 1)
    assert.equal(f.draft(), 'Keep my draft')
  }
})

test('document annotation: two Enter presses in a row add only one note, editor closes at once', () => {
  const f = annotationInsertionFixture()
  f.probeSession()
  const docPath = '/notes/demo.docx'
  f.showSel({ text: 'Selected document text', rect: f.rect, filePath: docPath, line: 3 })
  f.find(f.bubble(), 'dshq-bubble-cta').props.onClick()
  f.find(f.render('quote-pro-annotation-editor'), 'dshq-editor-input').props.onChange({ target: { value: 'Review this' } })
  const editor = f.render('quote-pro-annotation-editor')
  const input = f.find(editor, 'dshq-editor-input')
  const evt = { key: 'Enter', preventDefault() {}, stopPropagation() {} }
  input.props.onKeyDown(evt)
  input.props.onKeyDown(evt)
  const notes = f.docNotes(docPath)
  assert.equal(notes.length, 1, 'second Enter in the same frame is ignored')
  assert.equal(notes[0].comment, 'Review this')
  assert.equal(f.editorOpen(), false, 'editor is closed synchronously, not after a delay')
  assert.match(String(f.toast().text), /已加入文件批注|Annotation added/) // fixture locale is en-US
})

test('Display resources: both locales and the existing icon are exported and packaged', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.exports['./client'], './lib/client.js')
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
  assert.equal(pkg.exports['./icon'], './docs/images/icon-180.png')
  assert.ok(pkg.files.includes('locale'))
  assert.ok(pkg.files.includes('docs'))
  for (const language of ['en', 'zh']) {
    const dict = JSON.parse(readFileSync(new URL('../locale/' + language + '.json', import.meta.url), 'utf8'))
    assert.deepEqual(Object.keys(dict.meta).sort(), ['description', 'title'])
    assert.ok(dict.meta.title.trim())
    assert.ok(dict.meta.description.trim())
  }
  const icon = readFileSync(new URL('../docs/images/icon-180.png', import.meta.url))
  assert.deepEqual([...icon.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
  assert.ok(icon.length <= 256 * 1024)
})

test('Composer chips: native quote and @reference survive an annotation rewrite', () => {
  const oldDraft = [
    '> 第一行原文',
    '> 第二行原文',
    '',
    '【批注 1 · 第3轮 · DSH 回复】',
    '被批注的老原文',
    '批注：老的评语',
    '',
    '用户自己写的 @notes.md 和别的字',
  ].join('\n')
  // 我们的重写：剥掉旧批注块，再把新的批注段追加到末尾（与 insert() 的管线一致）
  const userText = stripQuoteBlocks(oldDraft, ['被批注的老原文'])
  const section = renderAnnotationSection([{ turn: 2, kind: 'reply', quote: '被批注的老原文', comment: '老的评语', at: 1 }])
  const nextDraft = [userText, section].filter((s) => s !== '').join('\n\n')

  const st = {
    draft: oldDraft,
    occurrences: [{
      occurrenceId: 'occ-1',
      source: 'file',
      ref: 'dsh-resource://file/absolute/D:/ws/notes.md',
      label: 'notes.md',
      clipboardText: '@notes.md',
      offset: oldDraft.indexOf('@notes.md'),
      length: '@notes.md'.length,
    }],
  }
  const chips = carryComposerChips(st, oldDraft, nextDraft)
  assert.equal(chips.quotes.length, 1)
  assert.equal(chips.quotes[0].text, '第一行原文\n第二行原文')
  assert.equal(nextDraft.slice(chips.quotes[0].offset, chips.quotes[0].offset + chips.quotes[0].length), '> 第一行原文\n> 第二行原文')
  assert.equal(chips.references.length, 1)
  assert.equal(chips.references[0].occurrenceId, undefined)
  assert.equal(chips.references[0].clipboardText, '@notes.md')
  assert.equal(nextDraft.slice(chips.references[0].offset, chips.references[0].offset + chips.references[0].length), '@notes.md')
})

test('Composer chips: a quote that only existed inside the removed block is not resurrected', () => {
  const oldDraft = [
    '【批注 1 · 第1轮 · DSH 回复】',
    '> 被引用进批注块的文字',
    '批注：评语',
  ].join('\n')
  const nextDraft = ''
  const chips = carryComposerChips({ draft: oldDraft, occurrences: [] }, oldDraft, nextDraft)
  assert.equal(chips.quotes.length, 0)
  assert.equal(chips.references.length, 0)
})

test('Composer chips: setDraftKeepingChips uses an object only when chips exist', () => {
  const calls = []
  const input = {
    setDraft(arg) { calls.push(arg) },
  }
  const plain = setDraftKeepingChips(input, { draft: '普通文字', occurrences: [] }, '普通文字和更多')
  assert.equal(plain, 0)
  assert.equal(typeof calls[0], 'string')

  const oldDraft = '> 引用一行\n\n用户文字'
  const kept = setDraftKeepingChips(input, { draft: oldDraft, occurrences: [] }, '用户文字')
  assert.equal(kept, 0) // 引用被删掉了（新草稿里没有那行）→ 没有 chip 可保留
  assert.equal(typeof calls[1], 'string')

  const kept2 = setDraftKeepingChips(input, { draft: oldDraft, occurrences: [] }, '> 引用一行\n\n用户文字 + 新批注')
  assert.equal(kept2, 1)
  assert.equal(typeof calls[2], 'object')
  assert.equal(calls[2].text, '> 引用一行\n\n用户文字 + 新批注')
  assert.equal(calls[2].quotes.length, 1)
  assert.equal(calls[2].references.length, 0)
})

test('Composer chips: decodeDraftQuote mirrors the host quoteTextOf rule', () => {
  assert.equal(decodeDraftQuote('> 甲\n>   乙\n>'), '甲\n  乙\n')
  assert.equal(nativeSurfaceRect(), null)
})

test('imageFilesOf：只认 clipboardData 里的图片文件（截图粘贴）', () => {
  const png = { name: 'a.png', type: 'image/png' }
  const jpg = { name: 'b.jpg', type: 'image/jpeg' }
  const txt = { name: 'c.txt', type: 'text/plain' }
  const fileItem = (type, file) => ({ kind: 'file', type, getAsFile: () => file })
  assert.deepEqual(imageFilesOf({ items: [fileItem('image/png', png), fileItem('text/plain', txt)], files: [] }), [png])
  assert.deepEqual(imageFilesOf({ items: [fileItem('image/png', png), fileItem('image/jpeg', jpg)], files: [] }), [png, jpg])
  // items 没有可用文件时回退到 files 列表
  assert.deepEqual(imageFilesOf({ items: [], files: [txt, jpg] }), [jpg])
  // 非图片 / 空 / 异常
  assert.deepEqual(imageFilesOf({ items: [fileItem('text/plain', txt)], files: [] }), [])
  assert.deepEqual(imageFilesOf(null), [])
  assert.deepEqual(imageFilesOf({ items: [{ kind: 'file', type: 'image/png', getAsFile: () => null }], files: [] }), [])
  assert.deepEqual(imageFilesOf({ get items() { throw new Error('boom') } }), [])
})

test('handleImagePaste：没有图片时不拦粘贴，有图片时拦下并回报失败原因', () => {
  // 纯文本粘贴：不能 preventDefault（要让文本正常落到输入框里）
  const textEvent = { clipboardData: { items: [{ kind: 'string', type: 'text/plain' }], files: [] }, prevented: 0, preventDefault() { this.prevented += 1 } }
  const notes = []
  assert.equal(handleImagePaste(textEvent, () => null, (ok, text) => notes.push({ ok, text })), false)
  assert.equal(textEvent.prevented, 0)
  assert.deepEqual(notes, [])

  // 图片：拦下（不让浏览器插脏数据），当前环境没有宿主服务 → 提示改为粘到主输入框
  const img = { name: 'shot.png', type: 'image/png' }
  const imgEvent = { clipboardData: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => img }], files: [] }, prevented: 0, stopped: 0, preventDefault() { this.prevented += 1 }, stopPropagation() { this.stopped += 1 } }
  assert.equal(handleImagePaste(imgEvent, () => null, (ok, text) => notes.push({ ok, text })), true)
  assert.equal(imgEvent.prevented, 1)
  assert.equal(imgEvent.stopped, 1)
  assert.equal(notes.length, 1)
  assert.equal(notes[0].ok, false)
  assert.ok(notes[0].text.includes('主输入框'), '失败时要提示图片改粘到主输入框')
})

test('buildQuoteHeader：同一条消息里重复出现时补上文/下文，只有一处时不加', () => {
  // 重复出现（采集阶段算出来的上下文）
  const withCtx = buildQuoteHeader({ turn: 2, kind: 'assistant-step', ctxBefore: '如果你确实想省空间，可以', ctxAfter: '，但要保留展开按钮。' }, 1)
  assert.equal(withCtx, '【批注 1 · 第3轮 · DSH 回复 · 上文「如果你确实想省空间，可以」 · 下文「，但要保留展开按钮。」】')
  // 只出现一次：位置行保持原样（不引入噪音）
  const plain = buildQuoteHeader({ turn: 2, kind: 'assistant-step' }, 2)
  assert.equal(plain, '【批注 2 · 第3轮 · DSH 回复】')
})

test('buildQuoteHeader：上下文在「文件 · 路径」之前，路径仍在位置行末尾', () => {
  const header = buildQuoteHeader({ filePath: 'D:\\ws\\预算.xlsx', excel: { sheet: 'Sheet1', ref: 'B2:D7' }, ctxBefore: '前文', ctxAfter: '后文' }, 3)
  assert.ok(header.indexOf('上文「前文」') > 0, header)
  assert.ok(header.endsWith(':Sheet1!B2:D7】'), header)
  // 逗号上下文不影响 docSource 解析
  const parsed = parseDocSourceHeader(header + '（请按「Annotation 1：」…逐条回应）')
  assert.equal(parsed.path, 'D:\\ws\\预算.xlsx')
  assert.equal(parsed.path.indexOf('B2:D7'), -1)
})

test('sanitizeHeaderText：位置行里不能出现 】/【 和换行', () => {
  assert.equal(sanitizeHeaderText('a】b【c'), 'a〕b〔c')
  assert.equal(sanitizeHeaderText('  多行\n文字   带   空格 '), '多行 文字 带 空格')
  assert.equal(sanitizeHeaderText(null), '')
})

test('countOccurrences：统计非重叠出现次数', () => {
  assert.equal(countOccurrences('把引用块收进 chip，之后又把引用块收进 chip', '把引用块收进 chip'), 2)
  assert.equal(countOccurrences('aaa', 'aa'), 1)
  assert.equal(countOccurrences('abc', 'z'), 0)
  assert.equal(countOccurrences('abc', ''), 0)
  assert.equal(countOccurrences(null, 'x'), 0)
})

test('quoteContextOf：没有 DOM（无 document/Range）时安全返回 null', () => {
  assert.equal(quoteContextOf(null, null, 'x'), null)
  assert.equal(typeof quoteContextOf({}, { startContainer: null, startOffset: 0 }, 'x'), 'object')
})

test('renderAnnotationBlock：带上下文的条目，位置行里能看到上文/下文，原文行不受影响', () => {
  const block = renderAnnotationBlock({ turn: 1, kind: 'assistant-step', ctxBefore: '上文片段', ctxAfter: '下文片段', quote: '重复的原句', comment: '这条再压一下' }, 1, { instruction: true })
  const [header, quote] = block.split('\n')
  assert.ok(header.indexOf('上文「上文片段」') > 0, header)
  assert.ok(header.indexOf('（本条消息里的批注请按「Annotation 1：」') > 0, header)
  assert.equal(quote, '重复的原句')
  assert.ok(block.endsWith('批注：这条再压一下'))
})

test('renumberAnnotationsInDraft：重编号时保留上下文，只换编号', () => {
  const draft = '【批注 7 · 第3轮 · DSH 回复 · 上文「前一句」 · 下文「后一句」】\n重复的原句\n\n批注：x'
  const out = renumberAnnotationsInDraft(draft)
  assert.ok(out.indexOf('【批注 1 · 第3轮 · DSH 回复 · 上文「前一句」 · 下文「后一句」') === 0, out)
})

test('quoteContextOf：只在原文出现 ≥2 次时给上下文，且截取前后各 12 字', () => {
  const body = '先说结论。把引用块收进 chip，很有用。结尾又提到把引用块收进 chip 一次。'
  const q = '把引用块收进 chip'
  const first = body.indexOf(q)
  const second = body.indexOf(q, first + 1)
  const row = { textContent: body }
  const hadDoc = globalThis.document
  globalThis.document = {
    createRange() {
      let off = 0
      return {
        selectNodeContents() {},
        setEnd(_node, offset) { off = offset },
        toString() { return body.slice(0, off) },
      }
    },
  }
  try {
    const ctx = quoteContextOf(row, { startContainer: {}, startOffset: second }, q)
    assert.ok(ctx, '第二次出现应带上下文')
    assert.ok(ctx.before.length > 0 && ctx.after.length > 0, JSON.stringify(ctx))
    assert.ok(ctx.before.length <= 12 && ctx.after.length <= 12, JSON.stringify(ctx))
    // 只出现一次（含找不到）→ 不给上下文，位置行保持干净
    assert.equal(quoteContextOf(row, { startContainer: {}, startOffset: first }, '只出现一次的片段'), null)
  } finally {
    if (hadDoc === undefined) delete globalThis.document
    else globalThis.document = hadDoc
  }
})

// ============ 回合尾部的「引用提问 / 引用回答」两颗按钮（插件详情页可关） ============
// 这几条要真的渲染组件，所以自带一个最小 React 桩 —— 工厂里只用到 createElement / useMemo / useSyncExternalStore；
// 每条用例都用 captured.factory(...) 另起一份模块实例，开关那份内存缓存不跨用例串味。
const baseLocalStorage = globalThis.localStorage

/** 插件内部会 console.log 诊断日志，自检里不需要这些噪音 */
function withQuietConsole(fn) {
  const saved = console.log
  console.log = () => {}
  try { return fn() } finally { console.log = saved }
}

const tailChatFixture = (turn) => {
  const nodes = new Map([
    ['u' + turn, { key: 'u' + turn, kind: 'user', anchorSeq: 1, data: { content: [{ type: 'text', text: '这一轮的问题原文' }] } }],
    ['a' + turn, { key: 'a' + turn, kind: 'assistant-step', anchorSeq: 2, data: { turn, blocks: [{ kind: 'text', text: '这一轮的回答原文' }] } }],
  ])
  return { nodes, turnEnds: new Map(), locations: { getTurn: (t) => (t === turn ? ['u' + turn, 'a' + turn] : []) } }
}
const tailTurnProps = (turn) => ({ turn: { turn, end: { seq: 9 } }, seq: 3, sessionId: 'sess-tail', useChat: (sel) => sel(tailChatFixture(turn)) })

function makeTailReact() {
  const R = {
    __hooks: { notified: [], off: [] },
    createElement: (type, props, ...kids) => ({ type, props: props || {}, children: kids.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false) }),
    useMemo: (fn) => fn(),
    // 气泡（SelectionToolbar）那套组件还要用到这几个钩子；桩保持"无状态、无副作用"就够测订阅
    useState: (init) => [init, () => {}],
    useEffect() {}, useLayoutEffect() {},
    useRef: (current) => ({ current: current === undefined ? null : current }),
    useCallback: (fn) => fn,
    useSyncExternalStore(subscribe, getSnapshot) {
      const bucket = R.__hooks
      const off = subscribe(() => { bucket.notified.push(getSnapshot()) })
      if (typeof off === 'function') bucket.off.push(off)
      return getSnapshot()
    },
  }
  return R
}
/** 渲染一次；hooks.notified = 期间被"存储变了"通知到的快照（用来证明不刷新也能重渲染） */
function renderTail(react, Component, props) {
  react.__hooks = { notified: [], off: [] }
  const node = withQuietConsole(() => Component(props))
  return { node, hooks: react.__hooks }
}
/** 另起一份模块实例（工厂再跑一次），顺带压掉工厂启动时的诊断输出 */
const makeTailInstance = (react) => withQuietConsole(() => captured.factory((name) => (name === 'react' ? react : {})).__test)
/** 换掉 localStorage，返回一个能看盘上存了什么的句柄；用完必须 restore() */
function useTailStorage(raw, opts = {}) {
  const mem = new Map(raw === undefined ? [] : [[api.__test.TAIL_STORE_KEY, raw]])
  globalThis.localStorage = opts.broken
    ? { getItem() { throw new Error('SecurityError: storage disabled') }, setItem() { throw new Error('SecurityError: storage disabled') } }
    : { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => { mem.set(k, String(v)) }, removeItem: (k) => { mem.delete(k) } }
  if (opts.none) globalThis.localStorage = undefined
  const disk = (key = api.__test.TAIL_STORE_KEY) => (mem.has(key) ? mem.get(key) : null)
  return { mem, disk, restore: () => { globalThis.localStorage = baseLocalStorage } }
}
function tailWalk(node, out = []) {
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out }
  if (node && typeof node === 'object' && 'type' in node) {
    out.push(node)
    for (const c of node.children) tailWalk(c, out)
  }
  return out
}
const tailText = (node) => tailWalk(node).filter((el) => typeof el === 'string').join('')
const tailButtons = (node) => tailWalk(node).filter((el) => el.type === 'button')
const tailSwitchNodes = (node) => tailWalk(node).filter((el) => el.type === 'button' && el.props.role === 'switch')
/** 卡片里那颗「本机诊断」开关（按 aria-label 认，位置变了也不受影响） */
const diagSwitchOf = (node) => tailSwitchNodes(node).find((s) => String(s.props['aria-label'] || '').includes('127.0.0.1:47821'))
/** 卡片里那颗「并入宿主原生划词浮窗」开关 */
const mergeSwitchOf = (node) => tailSwitchNodes(node).find((s) => String(s.props['aria-label'] || '').includes('原生划词浮窗'))
const tailInputNodes = (node) => tailWalk(node).filter((el) => el.type === 'input')
/**
 * 只看"注入了哪些样式"：起一份模块实例，把 apply 里登记的 effect 全跑一遍，
 * document.createElement('style') 的 textContent 就是那段 CSS（真 DOM 才需要的 effect 抛错就忽略）。
 */
function styleFixture() {
  const styles = []
  const effects = new Map()
  let spec
  const document = {
    body: {}, head: { appendChild() {}, removeChild() {} }, querySelectorAll: () => [],
    createElement: (tag) => ({ tag, set textContent(v) { styles.push(String(v)) }, get textContent() { return '' } }),
    addEventListener() {}, removeEventListener() {},
  }
  const window = {
    __ModuleLoader__: { load: (value) => { spec = value } },
    getSelection: () => null, innerWidth: 390, innerHeight: 780,
    addEventListener() {}, removeEventListener() {},
  }
  runInNewContext(SOURCE, {
    window, document, console: { log() {}, error() {} },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
  })
  const slots = { inject: (_name, register) => register(), register: () => {} }
  const api = spec.factory(() => ({
    createElement: () => null, useMemo: (fn) => fn(),
    useSyncExternalStore: (_subscribe, getSnapshot) => (typeof getSnapshot === 'function' ? getSnapshot() : undefined),
    useState: () => [0, () => {}], useEffect() {}, useLayoutEffect() {}, useRef: () => ({ current: null }), useCallback: (fn) => fn,
  }))
  api.apply({
    get: (name) => name === 'slots' ? slots
      : name === 'locale' ? { getLocale: () => ({ active: 'zh-CN' }), subscribe: () => () => {} }
      : undefined,
    effect: (fn, name) => effects.set(name, fn),
  })
  for (const fn of effects.values()) { try { fn() } catch (e) { /* 需要真 DOM 的 effect 忽略 */ } }
  return { css: styles.join('\n'), api }
}

test('回合尾部：默认两颗引用按钮都渲染（新装/没设置过的用户无感）', () => {
  const store = useTailStorage()
  try {
    const react = makeTailReact()
    const t = makeTailInstance(react)
    assert.deepEqual(t.tailSwitchesSnapshot(), { quoteUser: true, quoteAssistant: true })
    const r = renderTail(react, t.TurnQuoteActions, tailTurnProps(90))
    assert.ok(r.node && r.node.props.className === 'dshq-tail', '两颗都在时应输出 .dshq-tail 容器')
    const buttons = tailButtons(r.node)
    assert.equal(buttons.length, 2, '默认应有两颗按钮')
    assert.deepEqual(buttons.map(tailText), ['引用提问', '引用回答'])
  } finally { store.restore() }
})

test('回合尾部开关：坏 JSON / 字段不是 boolean / 存储不可用 → 一律回落默认（两颗都在）', () => {
    for (const raw of ['{不是 json', 'null', '"yes"', '{}', '{"quoteUser":"false","quoteAssistant":null}', '{"quoteUser":1,"quoteAssistant":0}']) {
    const store = useTailStorage(raw)
    try {
      const react = makeTailReact()
      const t = makeTailInstance(react)
      assert.deepEqual(t.tailSwitchesSnapshot(), { quoteUser: true, quoteAssistant: true }, '读盘收敛：' + raw)
      const buttons = tailButtons(renderTail(react, t.TurnQuoteActions, tailTurnProps(91)).node)
      assert.deepEqual(buttons.map(tailText), ['引用提问', '引用回答'], '坏值不能让按钮凭空消失：' + raw)
    } finally { store.restore() }
  }
  // localStorage 整个不可用（隐私模式：取值就抛 / 对象不存在）都不能崩
  for (const opts of [{ broken: true }, { none: true }]) {
    const store = useTailStorage(undefined, opts)
    try {
      const react = makeTailReact()
      const t = makeTailInstance(react)
      assert.deepEqual(t.tailSwitchesSnapshot(), { quoteUser: true, quoteAssistant: true })
      const buttons = tailButtons(renderTail(react, t.TurnQuoteActions, tailTurnProps(92)).node)
      assert.equal(buttons.length, 2)
      // 存不下也不能抛：本次页面内仍然生效
      assert.equal(t.setTailQuoteSwitch('user', false).quoteUser, false)
      assert.equal(tailButtons(renderTail(react, t.TurnQuoteActions, tailTurnProps(93)).node).length, 1)
    } finally { store.restore() }
  }
})

test('插件详情页开关：关掉后那颗不渲染也不留占位，两颗都关连容器都不输出', () => {
  const store = useTailStorage()
  try {
    const react = makeTailReact()
    const t = captured.factory((name) => (name === 'react' ? react : {})).__test
    // 卡片只认 view:'page'（宿主只以 page 渲染一次；summary 之类不占位）
    assert.equal(renderTail(react, t.TailQuoteSettingsCard, { view: 'summary' }).node, null)
    const card = renderTail(react, t.TailQuoteSettingsCard, { view: 'page' }).node
    assert.ok(card && card.type === 'div' && card.props.className === 'dshq-settings', 'view:page 时应输出设置卡片')
    const switches = tailSwitchNodes(card)
    assert.equal(switches.length, 7, '七颗开关（引用提问 / 引用回答 / 快捷回复只在会话页 / 三颗直接发送 / 本机诊断）都带 role="switch"')
    // 快捷回复默认「只在会话页」开着、都不直接发送（先让用户自己看一眼再发），引用两颗与诊断默认开
    assert.deepEqual(switches.map((s) => s.props['aria-checked']), [true, true, true, false, false, false, true],
      '默认：引用两颗开、只在会话页开、三颗直接发送都关、诊断开')
    assert.equal(switches[2].props['aria-label'], '只在会话页显示这三枚图标', '作用范围那颗在快捷回复那一节的最上面')
    assert.ok(tailText(card).includes('当前这台浏览器'), '说明行要写明只存当前浏览器')
    // 「并入原生划词浮窗」那颗开关已经撤销，卡片里不该再有它
    assert.equal(switches.some((s) => String(s.props['aria-label'] || '').includes('原生划词浮窗')), false, '不该再有「并入原生划词浮窗」开关')
    assert.deepEqual(switches.map((s) => String(s.props['aria-label'] || '')).filter((s) => s.includes('快捷回复')),
      ['快捷回复 1：点一下直接发送', '快捷回复 2：点一下直接发送', '快捷回复 3：点一下直接发送'])
    // 三行快捷回复：每行一个图标框 + 一个文字框 + 一颗开关；输入框沿用即时写盘，没有 Save
    const fields = tailWalk(card).filter((el) => el.type === 'div' && el.props.className === 'dshq-settings-field')
    assert.equal(fields.length, 3, '三行快捷回复')
    const inputs = tailInputNodes(card)
    assert.equal(inputs.length, 6, '三行各两个输入框')
    assert.deepEqual(inputs.filter((i) => String(i.props.className).includes('dshq-quick-icon-input')).length, 3, '图标框用窄的图标类')
    assert.deepEqual(inputs.map((i) => i.props['aria-label']),
      ['快捷回复 1 图标', '快捷回复 1 文字', '快捷回复 2 图标', '快捷回复 2 文字', '快捷回复 3 图标', '快捷回复 3 文字'])
    assert.deepEqual(inputs.filter((i, k) => k % 2 === 0).map((i) => i.props.value), ['✅', '❓', '❌'], '图标框里是默认图标')
    assert.deepEqual(inputs.filter((i, k) => k % 2 === 1).map((i) => i.props.value), ['批准', '这是什么？', '这里不对，请修正'], '文字框里是默认文案')
    assert.deepEqual(inputs.map((i) => i.props.maxLength), [16, 200, 16, 200, 16, 200], '图标框 16、文字框 200')
    assert.ok(inputs.every((i) => typeof i.props.placeholder === 'string' && i.props.placeholder !== ''), '每格都有 placeholder，知道该填什么')
    // 这一行里有输入框：所以不做"整行可点"，只有开关本体翻转（否则点输入框会把开关顺带翻了）
    assert.ok(fields.every((row) => typeof row.props.onClick !== 'function'), '快捷回复那一行不能整行可点')
    // 勾上第 2 行「直接发送」：即时写盘（另一份存储键），再画出来的气泡当场带上下
    // （按 aria-label 认，别按数组下标——卡片上加一颗开关就会把下标整体挪位）
    const sendSwitch = (n) => switches.find((sw) => String(sw.props['aria-label'] || '').includes('快捷回复 ' + n + '：'))
    sendSwitch(2).props.onClick()
    assert.equal(JSON.parse(store.disk(t.PILL_QUICK_REPLIES_KEY))[1].send, true, '勾一下即时写盘')
    assert.equal(t.quickRepliesSnapshot()[1].send, true, '内存里的快照同步跟上')
    assert.equal(t.quickRepliesSnapshot()[0].send, false, '只有被点那一行变了')
    // 改图标 / 文字：写的是原文（空格照留），生效值在读取侧收敛
    inputs[1].props.onChange({ target: { value: '  这个方案再想想  ' } })
    assert.equal(JSON.parse(store.disk(t.PILL_QUICK_REPLIES_KEY))[0].text, '  这个方案再想想  ', '存原文，不吞空格')
    assert.equal(t.quickRepliesSnapshot()[0].text, '这个方案再想想', '读取侧 trim 后才生效')
    inputs[0].props.onChange({ target: { value: '👍🏽' } })
    assert.equal(t.quickRepliesSnapshot()[0].icon, '👍🏽', '图标即时生效')

    // 关掉「引用提问」：tail 里只剩「引用回答」，且 .dshq-tail 容器里没有被占位的空节点
    switches[0].props.onClick()
    assert.equal(store.disk(), JSON.stringify({ quoteUser: false, quoteAssistant: true }), '点一下即时写盘')
    let buttons = tailButtons(renderTail(react, t.TurnQuoteActions, tailTurnProps(94)).node)
    assert.deepEqual(buttons.map(tailText), ['引用回答'])

    // 再关掉「引用回答」：整条 tail 不渲染（不留空行）
    const card2 = renderTail(react, t.TailQuoteSettingsCard, { view: 'page' }).node
    tailSwitchNodes(card2)[1].props.onClick()
    assert.equal(store.disk(), JSON.stringify({ quoteUser: false, quoteAssistant: false }))
    assert.equal(renderTail(react, t.TurnQuoteActions, tailTurnProps(95)).node, null, '两颗都关时不输出容器')

    // 只留一颗的反向组合：关「引用回答」保留「引用提问」
    const store2 = useTailStorage(JSON.stringify({ quoteUser: true, quoteAssistant: false }))
    try {
      const react2 = makeTailReact()
      const t2 = makeTailInstance(react2)
      assert.deepEqual(tailButtons(renderTail(react2, t2.TurnQuoteActions, tailTurnProps(96)).node).map(tailText), ['引用提问'])
    } finally { store2.restore() }
  } finally { store.restore() }
})

test('设置卡片手机化：整行至少 32px 热区、开关 46×28、输入框 30px，颜色只用宿主变量', () => {
  const f = styleFixture()
  assert.ok(f.css.includes('.dshq-settings-row'), '应注入设置卡片的样式')
  assert.match(f.css, /\.dshq-settings-row\{[^}]*min-height:\s*32px/, '开关行至少 32px 高（整行可点）')
  assert.match(f.css, /\.dshq-settings-row\{[^}]*cursor:\s*pointer/, '开关行有 pointer 光标，看得出可点')
  assert.match(f.css, /\.dshq-switch\{[^}]*width:\s*46px/, '开关本体宽 46px')
  assert.match(f.css, /\.dshq-switch\{[^}]*height:\s*28px/, '开关本体高 28px')
  assert.match(f.css, /\.dshq-switch\{[^}]*box-sizing:\s*border-box/, '开关用 border-box，边框不吃尺寸')
  assert.match(f.css, /\.dshq-switch-knob\{[^}]*width:\s*22px/, '圆点 22px')
  assert.match(f.css, /\.dshq-switch-knob\{[^}]*margin-left:\s*3px/, '圆点留 3px 起始边距')
  assert.match(f.css, /\.dshq-switch-on \.dshq-switch-knob\{[^}]*translateX\(18px\)/, '开启时圆点走 18px，不出轨道')
  assert.match(f.css, /\.dshq-settings-field\{[^}]*min-height:\s*32px/, '快捷回复那一行也有 32px 热区')
  assert.match(f.css, /\.dshq-settings-input\{[^}]*height:\s*30px/, '输入框 30px 高')
  assert.match(f.css, /\.dshq-settings-input\{[^}]*min-width:\s*0/, '输入框可收缩，窄屏不撑破')
  const found = []
  for (const m of f.css.matchAll(/var\(--dsw-[a-z0-9-]+/g)) found.push(m[0].slice(4))
  const cssVars = [...new Set(found)].filter((v) => !v.startsWith('--dsw-alias-'))
  assert.deepEqual(cssVars, [], '只用宿主 --dsw-alias-* 变量，越界的有：' + cssVars.join(','))
  const hardcoded = [...f.css.matchAll(/(?:background|color|border-color):\s*#[0-9a-fA-F]{3,8}/g)]
  assert.equal(hardcoded.length, 0, '新样式不该写死颜色')
})

test('开关翻转后回合尾部立即重渲染：订阅链路有效，不用刷新页面', () => {
  const store = useTailStorage()
  try {
    const react = makeTailReact()
    const t = makeTailInstance(react)
    // 先渲染一次（此时订阅已挂上），再从卡片那颗开关关掉「引用提问」
    const first = renderTail(react, t.TurnQuoteActions, tailTurnProps(97))
    assert.equal(tailButtons(first.node).length, 2)
    const card = renderTail(react, t.TailQuoteSettingsCard, { view: 'page' }).node
    tailSwitchNodes(card)[0].props.onClick()
    // 通知回调（宿主 useSyncExternalStore 注册的 onStoreChange）确实被叫醒，且带的是新快照
    const notified = first.hooks.notified.filter((s) => s && typeof s.quoteUser === 'boolean')
    assert.ok(notified.length > 0, 'tail 组件的订阅没有被通知')
    assert.equal(notified[0].quoteUser, false, '通知里的快照应已是关掉后的值')
    // 重渲染后那颗真的没了（另一颗仍在）
    assert.deepEqual(tailButtons(renderTail(react, t.TurnQuoteActions, tailTurnProps(98)).node).map(tailText), ['引用回答'])
    for (const off of first.hooks.off) off()
    t.setTailQuoteSwitch('user', true)
    assert.deepEqual(tailButtons(renderTail(react, t.TurnQuoteActions, tailTurnProps(99)).node).map(tailText), ['引用提问', '引用回答'])
  } finally { store.restore() }
})

test('本机诊断开关：默认开（发往 127.0.0.1:47821），卡片第三颗关掉后一个请求都不发，再开当场恢复', async () => {
  const store = useTailStorage()
  const savedFetch = globalThis.fetch
  const sent = []
  globalThis.fetch = (url, init) => { sent.push({ url, body: init && init.body }); return Promise.resolve({ ok: true }) }
  const pings = () => sent.filter((s) => /\/ping$/.test(s.url)).length
  const postList = () => sent.filter((s) => !/\/ping$/.test(s.url))
  const posts = () => postList().length
  try {
    const react = makeTailReact()
    const t = makeTailInstance(react)
    await new Promise((r) => setTimeout(r, 0)) // 让启动那次 ping 落定（探测成功后会把启动期排队的日志刷出去）
    assert.equal(t.diagSwitchSnapshot(), true, '诊断默认开')
    assert.equal(t.DIAG_URL, 'http://127.0.0.1:47821/dsh-quote-pro', '本机地址固定')
    assert.equal(pings(), 1, '默认开时启动会探测一次本机端口')
    const basePosts = posts()
    assert.ok(basePosts >= 1, '启动期排队的 module:materialized 应在探测成功后刷出去')
    withQuietConsole(() => t.report('diag-on', 'hello'))
    assert.equal(posts() - basePosts, 1, '默认开时应发一条诊断')
    assert.equal(postList()[postList().length - 1].url, t.DIAG_URL)
    assert.equal(postList()[postList().length - 1].body, 'diag-on hello')
    const gatedPosts = posts()
    const gatedPings = pings()

    // 卡片上「本机诊断」那颗（role=switch，键盘可操作）关掉 → 即时生效 + 即时写盘
    const card = renderTail(react, t.TailQuoteSettingsCard, { view: 'page' }).node
    assert.equal(tailSwitchNodes(card).length, 7, '引用两颗 + 只在会话页 + 快捷回复三颗直接发送 + 本机诊断')
    diagSwitchOf(card).props.onClick()
    assert.equal(t.diagSwitchSnapshot(), false)
    assert.equal(store.disk(t.DIAG_STORE_KEY), JSON.stringify({ enabled: false }), '点一下即时写盘')
    withQuietConsole(() => { t.report('diag-off', 'silent'); t.report('diag-off-2', 'silent') })
    assert.equal(posts() - gatedPosts, 0, '关掉后不再发诊断日志')
    assert.equal(pings() - gatedPings, 0, '关掉后连探测 ping 也不再发')

    // 重新打开：不用刷新就恢复发送
    const card2 = renderTail(react, t.TailQuoteSettingsCard, { view: 'page' }).node
    diagSwitchOf(card2).props.onClick()
    await new Promise((r) => setTimeout(r, 0))
    withQuietConsole(() => t.report('diag-back-on', 'again'))
    assert.equal(posts() - gatedPosts, 1, '重新打开后即时恢复发送，不用刷新')
    assert.equal(pings() - gatedPings, 1, '重新打开会立刻重新探测一次')

    // 存成 false 的新实例：启动就不发；非法值一律回落默认（开）
    assert.equal(t.normalizeDiagSwitch('{坏 json'), true)
    assert.equal(t.normalizeDiagSwitch('{"enabled":"false"}'), true)
    assert.equal(t.normalizeDiagSwitch('{"enabled":false}'), false)
    store.mem.set(t.DIAG_STORE_KEY, JSON.stringify({ enabled: false }))
    const coldPosts = posts()
    const coldPings = pings()
    const t2 = makeTailInstance(makeTailReact())
    await new Promise((r) => setTimeout(r, 0))
    assert.equal(t2.diagSwitchSnapshot(), false, '盘上存着关掉 → 新页面仍是关掉')
    withQuietConsole(() => t2.report('stored-off', 'silent'))
    assert.equal(posts() - coldPosts, 0, '按盘上的设置继续关掉，一条都不发')
    assert.equal(pings() - coldPings, 0, '按盘上的设置连探测都不发')
  } finally { globalThis.fetch = savedFetch; store.restore() }
})

// 座名/key 写错 → 宿主查不到这张卡片；座不存在（老宿主）时也不能连累别的注册。
test('注册接线：卡片挂 plugins.bundle.config（key=包名）；座不存在只是没卡片，其它注册照常', () => {
  const store = useTailStorage()
  try {
    for (const hasSlot of [true, false]) {
      const react = makeTailReact()
      const mod = withQuietConsole(() => captured.factory((name) => (name === 'react' ? react : {})))
      const seen = []
      const registered = []
      const slots = {
        inject: (name, cb) => {
          seen.push(name)
          if (name === 'plugins.bundle.config' && !hasSlot) throw new Error('slot not found（老宿主没这个座）')
          cb()
        },
        register: (opts, component) => registered.push({ opts, component }),
      }
      withQuietConsole(() => mod.apply({ get: (name) => (name === 'slots' ? slots : undefined), effect: () => {} }))
      const tail = registered.find((r) => r.opts && r.opts.id === 'quote-turn-actions')
      const card = registered.find((r) => r.opts && r.opts.name === 'plugins.bundle.config')
      assert.ok(tail, '回合尾部注册不受影响（座名 + id + order 都在）')
      assert.equal(tail.opts.name, 'conversation.chat.turnTail')
      assert.equal(tail.opts.order, 10)
      if (hasSlot) {
        assert.ok(card, '有座时卡片应注册上')
        assert.deepEqual(card.opts, { name: 'plugins.bundle.config', key: 'dsh-quote-annotate-pro' }, 'key 必须是本 bundle 的包名')
        assert.equal(card.component, mod.__test.TailQuoteSettingsCard)
      } else {
        assert.equal(card, undefined, '没这个座就没有卡片条目')
        assert.ok(seen.length >= 10, '座不存在也照常把后面的注册跑完：' + seen.length)
      }
    }
  } finally { store.restore() }
})
// ============ 划词气泡里的快捷回复（三枚图标 + 是否直接发送） ============

const QUICK_DEFAULTS = [
  { icon: '✅', text: '批准', send: false },
  { icon: '❓', text: '这是什么？', send: false },
  { icon: '❌', text: '这里不对，请修正', send: false },
]

test('气泡快捷回复的存储：三枚默认（图标 + 文案 + 都不直接发送）；文案 trim 后截 200 字，图标按码点截 4、留空回落该位默认', () => {
  const store = useTailStorage()
  try {
    const t = makeTailInstance(makeTailReact())
    assert.equal(t.QUICK_REPLY_SLOTS, 3, '三枚（原生浮窗那 4 条已撤销）')
    assert.deepEqual(t.quickRepliesSnapshot(), QUICK_DEFAULTS, '默认三枚：图标 + 现成的话，都不直接发送（先让用户自己看一眼再发）')
    // 生效文案是一整句话（最多 200 字），不再是按钮上的短标签
    const longText = '一'.repeat(220)
    const longIcon = '👍🏽'.repeat(10)
    const norm = t.normalizeQuickReplies(JSON.stringify([
      { icon: ' 👍 ', text: '  批准一下下  ', send: true },
      { icon: '   ', text: '   ', send: false },
      { icon: longIcon, text: longText, send: true },
    ]))
    assert.deepEqual(norm.map((s) => s.text), ['批准一下下', '', '一'.repeat(200)], 'trim + 截 200 字；纯空白 = 这枚隐藏')
    assert.deepEqual(norm.map((s) => s.icon), ['👍', '❓', '👍🏽👍🏽'], '图标 trim 后按码点截 4；留空回落该位默认图标')
    assert.deepEqual(norm.map((s) => s.send), [true, false, true])
    // 三个 setter：即时写盘 + 即时生效，没有 Save 按钮
    t.setQuickReplyIcon(0, '👍🏽')
    t.setQuickReplyText(1, '这个方案再想想')
    t.setQuickReplySend(2, true)
    assert.deepEqual(t.quickRepliesSnapshot(), [
      { icon: '👍🏽', text: '批准', send: false },
      { icon: '❓', text: '这个方案再想想', send: false },
      { icon: '❌', text: '这里不对，请修正', send: true },
    ])
    // 存储键是用户设置的落点，改名就等于把老用户的设置弄丢：这里按字面量钉住
    assert.equal(t.PILL_QUICK_REPLIES_KEY, 'dsh-quote-pro:pill:quick-replies', '存储键固定')
    const disk = JSON.parse(store.disk('dsh-quote-pro:pill:quick-replies'))
    assert.equal(disk.length, 3, '盘上固定 3 条对象')
    assert.equal(disk[0].icon, '👍🏽')
    assert.equal(disk[2].send, true)
    // 存原文：打字途中的空格不能被吞掉（生效值在读取侧才 trim）
    t.setQuickReplyText(0, '  先看看数据  ')
    assert.equal(JSON.parse(store.disk('dsh-quote-pro:pill:quick-replies'))[0].text, '  先看看数据  ', '写盘存的是原文')
    assert.equal(t.quickReplyRawSnapshot()[0].text, '  先看看数据  ', '卡片输入框读的是原文')
    assert.equal(t.quickRepliesSnapshot()[0].text, '先看看数据', '读取侧 trim 后才生效')
    // 文字清空 = 那枚隐藏；图标原文留着，再填回文案时图标还在
    t.setQuickReplyText(1, '')
    assert.equal(t.quickRepliesSnapshot()[1].text, '')
    assert.equal(t.quickRepliesSnapshot()[1].icon, '❓')
    // setter 传的 send 只认真 true：'true' / 1 / 对象都不算（否则用户没勾却被自动发送）
    for (const bad of ['true', 1, {}, 'no']) {
      t.setQuickReplySend(0, bad)
      assert.equal(t.quickRepliesSnapshot()[0].send, false, 'send 只认 === true，收到：' + JSON.stringify(bad))
    }
    // 快照引用稳定：内容没变就不换新数组（宿主才不会白重渲染）
    assert.equal(t.quickRepliesSnapshot() === t.quickRepliesSnapshot(), true)
    t.setQuickReplySend(0, true)
    assert.equal(t.quickRepliesSnapshot() === t.quickRepliesSnapshot(), true)
  } finally { store.restore() }
})

test('快捷回复的坏数据：整套回落默认（缺位只按该位默认补）；旧的 4 条字符串也按坏数据处理；存储不可用也不崩', () => {
  const store = useTailStorage()
  try {
    const t = makeTailInstance(makeTailReact())
    // 整套回落默认：坏 JSON / 不是数组 / 条数超过 3 / 元素不是对象 / 字段类型不对（含手写 send:"true"）
    const bad = [
      '{坏 json', '"批准"', 'null', '', '{"a":1}',
      JSON.stringify(['批准', '这是什么？', '', '']),
      JSON.stringify(['批准', '这是什么？']),
      JSON.stringify([{ icon: '✅', text: '甲', send: false }, { icon: '❌', text: '乙', send: false }, { icon: '⭐', text: '丙', send: false }, { icon: '🌟', text: '丁', send: false }]),
      JSON.stringify([{ icon: '✅', text: '甲', send: 'true' }]),
      JSON.stringify([[{ icon: '✅', text: '甲', send: false }]]),
      JSON.stringify([{ icon: 1, text: '甲', send: false }]),
      JSON.stringify([{ icon: '✅', text: 42, send: false }]),
    ]
    for (const raw of bad) assert.deepEqual(t.normalizeQuickReplies(raw), QUICK_DEFAULTS, '整套回落默认：' + raw)
    // 缺位只按该位默认补，已填的那位保留
    assert.deepEqual(t.normalizeQuickReplies(JSON.stringify([{ icon: '⭐', text: '就按这个来', send: true }])), [
      { icon: '⭐', text: '就按这个来', send: true },
      QUICK_DEFAULTS[1], QUICK_DEFAULTS[2],
    ])
    // 空数组 = 三个位置都缺 → 全默认
    assert.deepEqual(t.normalizeQuickReplies('[]'), QUICK_DEFAULTS)
    // 存储不可用：读默认、写也不抛（本次页面内仍然生效，换新实例回到默认）
    const broken = useTailStorage(undefined, { broken: true })
    try {
      const t2 = makeTailInstance(makeTailReact())
      assert.deepEqual(t2.quickRepliesSnapshot(), QUICK_DEFAULTS)
      assert.equal(t2.setQuickReplySend(1, true)[1].send, true, '存不下也要当场生效')
      assert.deepEqual(makeTailInstance(makeTailReact()).quickRepliesSnapshot(), QUICK_DEFAULTS, '换新实例回到默认')
    } finally { broken.restore() }
  } finally { store.restore() }
})

test('点气泡上的快捷回复图标：引用块 + 那句话填进输入框，@ chip 还在；不打开批注框、不自动发送，写成功才收气泡', () => {
  const f = annotationInsertionFixture()
  f.probeSession()
  f.showSel({ text: 'Selected reply', rect: f.rect, anchorKey: 'reply-1', turn: 0, kind: 'assistant-step', chatSelection: true })
  // 输入框里已有一个 @ 引用 chip：走 setDraftKeepingChips 才不会被拍平成普通文字
  f.setDraft('Draft @review.md keep')
  f.addOccurrence(6, 10)
  const btns = f.quickButtons()
  assert.equal(btns.length, 3, '气泡上三枚图标')
  assert.equal(f.selVisible(), true, '点之前气泡在屏上')
  btns[0].props.onClick()
  assert.equal(f.editorOpen(), false, '不打开批注编辑框')
  assert.equal(f.calls.includes('submit'), false, '没勾「直接发送」就不该自动发送')
  assert.equal(f.calls.filter((c) => c === 'setDraft').length, 1, '只写一次草稿')
  assert.deepEqual(f.calls, ['setDraft', 'focus'], '填好后聚焦输入框等用户自己发')
  const draft = f.draft()
  assert.ok(draft.includes('Draft @review.md keep'), '原有草稿保留：\n' + draft)
  assert.ok(draft.includes('Selected reply'), '引用正文进来了：\n' + draft)
  assert.ok(draft.includes('Comment: 批准'), '那句话作为评语行：\n' + draft)
  assert.ok(/^【Annotation 1 · Turn 1 · DSH reply/m.test(draft), '位置行还在（首条还带回复格式指令）：\n' + draft)
  const lastArg = f.setDraftArgs[f.setDraftArgs.length - 1]
  assert.ok(lastArg && typeof lastArg === 'object', '有 chip 时应走对象形式 setDraft')
  assert.equal(lastArg.references.length, 1, '@ 引用 chip 被带过来，没被拍平成普通文字')
  assert.ok(f.toast().text.includes('批准') && f.toast().ok === true, '给出可读的成功提示：' + f.toast().text)
  assert.equal(f.selVisible(), false, '真写进去了才收尾：气泡收起、选区清掉')
  // 文字被清空的那一枚：按钮根本不存在（上一用例已验），这里验"选中空白"这条路
  f.showSel({ text: '   \n ', rect: f.rect, anchorKey: 'reply-1', turn: 0, kind: 'assistant-step', chatSelection: true })
  const before = f.draft()
  const callsBefore = f.calls.length
  f.quickButtons()[0].props.onClick()
  assert.equal(f.draft(), before, '选中空白不该往输入框塞引用块')
  assert.equal(f.calls.length, callsBefore, '也不该有任何输入框动作')
  assert.equal(f.selVisible(), true, '没写成功就不收尾：选区留着，可以直接再点一次')
  assert.equal(f.editorOpen(), false, '选中空白也不该开编辑框')
})

test('勾上「点一下直接发送」：填好就替用户发出去——宿主输入服务收到一次 submit(undefined, "click")，内容就是那块引用 + 那句话', () => {
  const f = annotationInsertionFixture()
  f.probeSession()
  f.showSel({ text: 'Selected reply', rect: f.rect, anchorKey: 'reply-1', turn: 0, kind: 'assistant-step', chatSelection: true })
  f.setDraft('Keep my draft')
  f.setQuickReplySend(0, true)
  const btns = f.quickButtons()
  assert.ok(String(btns[0].props.className).includes('dshq-quick-send-now'), '按钮上看得出来这一枚会直接发')
  btns[0].props.onClick()
  assert.deepEqual(f.calls, ['setDraft', 'submit'], '先填草稿、再让宿主发送；不开编辑框、也不 focus')
  assert.equal(f.submitArgs.length, 1, '只发一次，不重复提交')
  const sent = f.submitArgs[0]
  assert.ok(sent.draft.includes('Selected reply'), '发出去的草稿里有引用原文：\n' + sent.draft)
  assert.ok(sent.draft.includes('Comment: 批准'), '发出去的草稿里有那句话：\n' + sent.draft)
  assert.ok(/^【Annotation 1 · Turn 1 · DSH reply/m.test(sent.draft), '发出去的仍是带编号的批注块：\n' + sent.draft)
  // mode 不传：落点交给用户自己的 Enter 偏好（queue / steer），我们不越权决定
  assert.equal(sent.mode, undefined, 'mode 不该由插件传')
  assert.equal(sent.source, 'click', 'source 说清是点的，不是回车的')
  assert.ok(f.toast().text.includes('批准') && f.toast().ok === true, '发送成功的提示：' + f.toast().text)
  assert.equal(f.selVisible(), false, '真发出去了才收尾')
  assert.equal(f.editorOpen(), false, '仍然不打开批注编辑框')
})

test('发送这一步失败（宿主没有 submit / submit 抛错）：草稿填好了也不清选区，气泡留着可以原地再点', () => {
  for (const opts of [{ noSubmit: true }, { submitThrows: true }]) {
    const f = annotationInsertionFixture(opts)
    f.probeSession()
    f.showSel({ text: 'Selected reply', rect: f.rect, anchorKey: 'reply-1', turn: 0, kind: 'assistant-step', chatSelection: true })
    f.setDraft('Keep my draft')
    f.setQuickReplySend(0, true)
    f.quickButtons()[0].props.onClick()
    const draft = f.draft()
    assert.ok(draft.includes('Comment: 批准'), '草稿已填好，用户自己按回车就行：\n' + draft)
    assert.equal(f.calls.filter((c) => c === 'submit').length, opts.submitThrows ? 1 : 0, '不循环重发：' + JSON.stringify(opts))
    assert.equal(f.selVisible(), true, '发送没成功 → 选区和气泡都留着，用户可以原地再点一次')
    assert.ok(f.toast().text !== '', '一定要给可读提示：' + f.toast().text)
    assert.equal(f.editorOpen(), false, '失败也不打开批注框')
  }
})

test('拿不到会话绑定：不静默失败——给可读提示、草稿不动、选区留着', () => {
  for (const sendNow of [false, true]) {
    const f = annotationInsertionFixture({ bindingAvailable: false })
    f.probeSession() // 会话 id 拿得到、但这条会话没有输入框绑定：走的才是"会话不可用"那条分支
    f.showSel({ text: 'Selected reply', rect: f.rect, anchorKey: 'reply-1', turn: 0, kind: 'assistant-step', chatSelection: true })
    if (sendNow) f.setQuickReplySend(0, true)
    const before = f.draft()
    f.quickButtons()[0].props.onClick()
    assert.equal(f.draft(), before, '填不进去就别改草稿')
    assert.deepEqual(f.calls, [], '没有任何输入框动作（也没发送）')
    assert.ok(/会话不可用|session unavailable/i.test(f.toast().text), '提示里要说清为什么填不进去：' + f.toast().text)
    assert.equal(f.selVisible(), true, '失败不收尾：选区留着，用户可以直接再点一次')
  }
})

test('快捷回复的埋点走 report：本机诊断开关关掉后，连「直接发送」这条也不会往本机端口发', async () => {
  const store = useTailStorage()
  const savedFetch = globalThis.fetch
  const sent = []
  globalThis.fetch = (url, init) => { sent.push({ url, body: init && init.body }); return Promise.resolve({ ok: true }) }
  const posts = () => sent.filter((s) => !/\/ping$/.test(s.url)).length
  try {
    const react = makeTailReact()
    const t = makeTailInstance(react)
    await new Promise((r) => setTimeout(r, 0))
    const base = posts()
    // 这份实例没有宿主服务：这条会走到失败埋点（quick:no-services），它同样受诊断开关门控
    withQuietConsole(() => t.appendQuoteWithComment({ text: 'x', turn: 0, kind: 'assistant-step' }, '批准', 'self-check'))
    const lines = sent.slice(base).map((s) => String(s.body || ''))
    assert.ok(lines.some((s) => s.includes('quick:no-services')), '埋点应该发出去：' + JSON.stringify(lines))
    assert.ok(lines.some((s) => s.includes('toast err |')), '失败时那条可读提示也进了埋点：' + JSON.stringify(lines))
    const gated = posts()
    withQuietConsole(() => t.setDiagSwitch(false))
    withQuietConsole(() => t.appendQuoteWithComment({ text: 'x', turn: 0, kind: 'assistant-step' }, '批准', 'self-check', true))
    assert.equal(posts(), gated, '诊断关掉后，快捷回复（含直接发送那条）的埋点一条也不发')
  } finally { globalThis.fetch = savedFetch; store.restore() }
})

test('卡片里改图标 / 文字 / 直接发送：已经画出来的气泡被通知，当场跟着变（不用刷新）', () => {
  const store = useTailStorage()
  try {
    const react = makeTailReact()
    const t = makeTailInstance(react)
    // 先摆出一条气泡：选区 store 里放一次选区，气泡才会画
    t.selectionStore.show({
      text: 'abc', rect: { left: 100, top: 100, right: 300, bottom: 130, width: 200, height: 30 },
      anchorKey: 'a1', turn: 0, kind: 'assistant-step', chatSelection: true,
    })
    const first = renderTail(react, t.SelectionToolbar, {})
    assert.ok(first.node && first.node.props.className === 'dshq-toolbar', '有选区时应画出气泡')
    assert.deepEqual(quickNodes(first.node).map((n) => n.children.join('')), ['✅', '❓', '❌'])
    t.setQuickReplyText(1, '换个说法')
    const notices = first.hooks.notified.filter((s) => Array.isArray(s))
    assert.ok(notices.length > 0, '改了文案，已画出来的那条气泡没被通知')
    assert.ok(notices.some((s) => s[1] && s[1].text === '换个说法'), '通知带回的快照里已是新文案：' + JSON.stringify(notices))
    let quick = quickNodes(renderTail(react, t.SelectionToolbar, {}).node)
    assert.equal(quick[1].props['aria-label'], '换个说法', '重画后文案跟着换')
    // 图标也当场换
    t.setQuickReplyIcon(0, '⭐')
    assert.equal(quickNodes(renderTail(react, t.SelectionToolbar, {}).node)[0].children.join(''), '⭐')
    // 文字清空 = 那枚当场消失；再填回来又当场出现（都不需要重注册）
    t.setQuickReplyText(1, '')
    assert.deepEqual(quickNodes(renderTail(react, t.SelectionToolbar, {}).node).map((n) => n.children.join('')), ['⭐', '❌'], '清空后那枚不留占位')
    t.setQuickReplyText(1, '再看一眼')
    assert.equal(quickNodes(renderTail(react, t.SelectionToolbar, {}).node)[1].props['aria-label'], '再看一眼')
    // 勾上「直接发送」：已画出来的那颗当场带上直接发送的样式与说明
    t.setQuickReplySend(2, true)
    const last = quickNodes(renderTail(react, t.SelectionToolbar, {}).node)[2]
    assert.ok(String(last.props.className).includes('dshq-quick-send-now'))
    assert.ok(String(last.props.title).includes('直接发送'))
    // 卡片与气泡用的是同一份存储：卡片那侧也被通知
    const card = renderTail(react, t.TailQuoteSettingsCard, { view: 'page' })
    t.setQuickReplySend(0, true)
    assert.ok(card.hooks.notified.some((s) => Array.isArray(s) && s[0] && s[0].send === true), '卡片那侧没被通知（同一份存储）')
    for (const off of first.hooks.off.concat(card.hooks.off)) off()
  } finally { store.restore() }
})

test('气泡上的快捷回复：视觉 32×32、热区扩到 40×40，颜色只用宿主变量', () => {
  const f = styleFixture()
  assert.match(f.css, /\.dshq-quick\{[^}]*width:\s*32px/, '图标按钮视觉 32px 宽')
  assert.match(f.css, /\.dshq-quick\{[^}]*height:\s*32px/, '图标按钮视觉 32px 高')
  assert.match(f.css, /\.dshq-quick\{[^}]*box-sizing:\s*border-box/, '用 border-box，边框不吃尺寸')
  assert.match(f.css, /\.dshq-quick\{[^}]*position:\s*relative/, '为热区伪元素定位')
  assert.match(f.css, /\.dshq-quick::after\{[^}]*inset:\s*-4px/, '热区往外扩 4px（32 + 8 = 40×40）')
  assert.match(f.css, /\.dshq-quick::after\{[^}]*position:\s*absolute/, '热区用绝对定位，不挤压别的按钮')
  assert.match(f.css, /\.dshq-quick-send-now\{/, '勾上直接发送的那颗有独立样式')
  assert.match(f.css, /\.dshq-quick-icon-input\{/, '图标输入框用窄的专用宽度')
  assert.ok(f.css.includes('.dshq-settings-input'), '输入框样式还在')
  assert.equal(f.css.includes('.dshq-pill-annotate'), false, '原生浮窗那颗的样式已删')
  const found = []
  for (const m of f.css.matchAll(/var\(--dsw-[a-z0-9-]+/g)) found.push(m[0].slice(4))
  const cssVars = [...new Set(found)].filter((v) => !v.startsWith('--dsw-alias-'))
  assert.deepEqual(cssVars, [], '只用宿主 --dsw-alias-* 变量，越界的有：' + cssVars.join(','))
  const hardcoded = [...f.css.matchAll(/(?:background|color|border-color):\s*#[0-9a-fA-F]{3,8}/g)]
  assert.equal(hardcoded.length, 0, '新样式不该写死颜色')
})
// ============ 快捷回复的作用范围（默认只在会话页）+ 判定依据 ============

test('作用范围开关：默认只在会话页 —— 聊天里画三枚图标，文档预览里不画但「批注」与 ✕ 照旧；关掉三处都画', () => {
  const f = selectionFixture()
  try {
    assert.equal(f.quickScope().chatOnly, true, '默认：只在会话页生效')
    // 聊天消息里的选区（宿主消息行带 data-chat-anchor-key / data-chat-flow-kind）
    const chatBubble = f.select(f.message)
    assert.equal(chatBubble.props.className, 'dshq-toolbar', '聊天里气泡照旧')
    assert.deepEqual(quickNodes(chatBubble).map((n) => n.children.join('')), ['✅', '❓', '❌'], '聊天里画三枚图标')
    // 文档预览里的选区（没有聊天流标记，只有 data-textpreview-url）
    const docBubble = f.select(f.preview)
    assert.equal(docBubble.props.className, 'dshq-toolbar', '文档预览里气泡照旧出现（不能让位、不能少预览文字）')
    assert.equal(quickNodes(docBubble).length, 0, '文档预览里不画那三枚图标')
    assert.ok(String(docBubble.children[1].props.className).includes('dshq-bubble-cta'), '「批注」还在')
    assert.equal(docBubble.children[docBubble.children.length - 1].children.join(''), '✕', '✕ 还在最后')
    assert.ok(docBubble.children[0].type === 'span', '选中文字预览也还在')
    // 关掉开关：三处都画（即时生效，不用重新选区）
    f.setQuickScope(false)
    assert.equal(quickNodes(f.select(f.preview)).length, 3, '关掉后文档预览也画三枚')
    assert.equal(quickNodes(f.select(f.message)).length, 3, '聊天里照旧画')
    // 再开回去：文档预览立刻不画，聊天里照旧画
    f.setQuickScope(true)
    assert.equal(quickNodes(f.select(f.preview)).length, 0, '开回去文档预览当场不画')
    assert.equal(quickNodes(f.select(f.message)).length, 3, '开回去聊天里照旧')
  } finally { f.dispose() }
})

test('作用范围判定：可编辑预览里划词（contenteditable）不算会话页 —— 有气泡有批注有 ✕，就是没有那三枚图标', () => {
  const f = selectionFixture({ previewEditable: true })
  try {
    const bubble = f.select(f.preview)
    assert.equal(bubble.props.className, 'dshq-toolbar', '可编辑预览本来就允许批注')
    assert.ok(bubble.children.some((el) => el && el.props && String(el.props.className).includes('dshq-close')), '✕ 照旧')
    assert.equal(quickNodes(bubble).length, 0, '但它在 contenteditable 里：不算会话页，不画图标')
    f.setQuickScope(false)
    assert.equal(quickNodes(f.select(f.preview)).length, 3, '关掉「只在会话页」才画')
  } finally { f.dispose() }
})

test('会话页判定是个具名函数：正向标记才算，输入框 / 可编辑区 / 预览 / 拿不到 DOM 都为假', () => {
  const f = pillRegistrationFixture({ localeActive: 'zh-CN' })
  const t = f.api.__test
  // 判据是"正向"的：只认宿主聊天流的行标记，不写成"不是预览就算会话"
  assert.ok(t.CHAT_FLOW_ROW_SEL.includes('data-chat-flow-kind'), '正向判据要含 data-chat-flow-kind（宿主聊天流行标记）')
  assert.ok(t.CHAT_FLOW_ROW_SEL.includes('data-chat-anchor-key'), '也含 data-chat-anchor-key（插件现有锚点定位一直在用）')
  for (const previewMarker of ['data-textpreview', 'data-pdf', 'data-code', 'data-excel', 'sidebar.right']) {
    assert.equal(t.CHAT_FLOW_ROW_SEL.includes(previewMarker), false, '正向判据里不该混进预览侧标记：' + previewMarker)
  }
  // 输入框 / 可编辑区永远先挡掉
  for (const chrome of ['textarea', 'input', 'contenteditable', 'data-composer-input']) {
    assert.ok(t.CHAT_UI_CHROME_SEL.includes(chrome), '输入框类标记要有：' + chrome)
  }
  // 假元素：closest(整串选择器) 命中与否由 hits 决定（真实 DOM 里由宿主渲染的属性决定）
  const el = (hits) => ({ closest: (selector) => (hits.includes(selector) ? { selector } : null) })
  assert.equal(t.selectionInChatFlow(el([t.CHAT_FLOW_ROW_SEL])), true, '落在聊天流行里 = 会话页')
  assert.equal(t.selectionInChatFlow(el([t.CHAT_FLOW_ROW_SEL, t.CHAT_UI_CHROME_SEL])), false, '同时在输入框/可编辑区里 = 不算会话页（先挡输入框）')
  assert.equal(t.selectionInChatFlow(el([t.CHAT_UI_CHROME_SEL])), false, '输入框里的选词不算会话页')
  assert.equal(t.selectionInChatFlow(el([])), false, '哪都没落（文档预览、设置页、侧栏空白）= 不算会话页')
  assert.equal(t.selectionInChatFlow(null), false, '拿不到锚点元素：按默认保守处理（不画图标）')
  assert.equal(t.selectionInChatFlow({}), false, '没有 closest：也不许抛，按 false')
  assert.equal(t.selectionInChatFlow({ closest() { throw new Error('detached node') } }), false, 'DOM 被拆了也不许抛')
})

test('作用范围的存储：默认 {chatOnly:true}；坏数据整套回落；即时写盘；存储不可用也不崩（本次页面内仍生效）', () => {
  const store = useTailStorage()
  try {
    const t = makeTailInstance(makeTailReact())
    assert.equal(t.QUICK_SCOPE_KEY, 'dsh-quote-pro:pill:quick-scope', '存储键固定')
    assert.deepEqual(t.quickScopeSnapshot(), { chatOnly: true }, '没设置过 = 只在会话页')
    // 关掉 → 即时写盘 + 快照跟上
    t.setQuickScopeChatOnly(false)
    assert.deepEqual(t.quickScopeSnapshot(), { chatOnly: false })
    assert.deepEqual(JSON.parse(store.disk('dsh-quote-pro:pill:quick-scope')), { chatOnly: false }, '点一下即时写盘（键名字面量）')
    t.setQuickScopeChatOnly(true)
    assert.deepEqual(JSON.parse(store.disk(t.QUICK_SCOPE_KEY)), { chatOnly: true })
    // setter 也只认真 boolean：传 'false' / 0 / 对象都按 false（关）存，不会存成字符串
    t.setQuickScopeChatOnly('false')
    assert.deepEqual(t.quickScopeSnapshot(), { chatOnly: false })
    // 读盘防御：一律回落默认（只在会话页）
    for (const raw of ['{坏 json', 'true', '"chatOnly"', 'null', '', '[]', '{"chatOnly":"false"}', '{"chatOnly":0}', '{"别的":true}']) {
      assert.deepEqual(t.normalizeQuickScope(raw), { chatOnly: true }, '坏值回落默认：' + raw)
    }
    // 只缺一半也算：chatOnly 不是 boolean → 回落 true
    assert.deepEqual(t.normalizeQuickScope('{"chatOnly":null}'), { chatOnly: true })
    // 快照引用稳定：内容没变不换新对象
    t.setQuickScopeChatOnly(false)
    assert.equal(t.quickScopeSnapshot() === t.quickScopeSnapshot(), true)
    // 存储不可用：读默认、写不抛，本次页面内仍然生效；换新实例回到默认
    const broken = useTailStorage(undefined, { broken: true })
    try {
      const t2 = makeTailInstance(makeTailReact())
      assert.deepEqual(t2.quickScopeSnapshot(), { chatOnly: true })
      assert.deepEqual(t2.setQuickScopeChatOnly(false), { chatOnly: false }, '存不下也要当场生效')
      assert.deepEqual(makeTailInstance(makeTailReact()).quickScopeSnapshot(), { chatOnly: true }, '换新实例回到默认')
    } finally { broken.restore() }
  } finally { store.restore() }
})

test('改「只在会话页」那颗开关：已经画出来的气泡当场重画（不用刷新、不用重新划词）', () => {
  const store = useTailStorage()
  try {
    const react = makeTailReact()
    const t = makeTailInstance(react)
    // 摆一条来自文档预览的选区（chatSelection 为假）：默认不该有图标
    t.selectionStore.show({
      text: 'abc', rect: { left: 100, top: 100, right: 300, bottom: 130, width: 200, height: 30 },
      filePath: '/notes/review.md', line: 12, mode: 'text',
    })
    const first = renderTail(react, t.SelectionToolbar, {})
    assert.ok(first.node && first.node.props.className === 'dshq-toolbar', '文档预览里气泡照旧出现')
    assert.equal(quickNodes(first.node).length, 0, '默认（只在会话页）：文档预览里不画图标')
    // 卡片上那颗开关翻一次：已画出来的气泡要被通知到
    const card = renderTail(react, t.TailQuoteSettingsCard, { view: 'page' })
    const scopeSwitch = tailSwitchNodes(card.node).find((sw) => String(sw.props['aria-label'] || '').includes('只在会话页'))
    assert.ok(scopeSwitch, '卡片里快捷回复那一节最上面那颗开关')
    assert.equal(scopeSwitch.props['aria-checked'], true, '默认开')
    scopeSwitch.props.onClick()
    assert.deepEqual(JSON.parse(store.disk(t.QUICK_SCOPE_KEY)), { chatOnly: false }, '点一下即时写盘')
    const notices = first.hooks.notified.filter((v) => v && typeof v === 'object' && !Array.isArray(v))
    assert.ok(notices.some((v) => v.chatOnly === false), '已画出来的那条气泡没被通知：' + JSON.stringify(notices))
    assert.equal(quickNodes(renderTail(react, t.SelectionToolbar, {}).node).length, 3, '重画后当场出现三枚图标')
    // 再关回去：也当场消失（Excel 预览那条选区同理，不是会话页）
    const card2 = renderTail(react, t.TailQuoteSettingsCard, { view: 'page' })
    tailSwitchNodes(card2.node).find((sw) => String(sw.props['aria-label'] || '').includes('只在会话页')).props.onClick()
    assert.equal(quickNodes(renderTail(react, t.SelectionToolbar, {}).node).length, 0, '开回去当场不画')
    // 会话页里的选区：两个方向都照旧画
    t.selectionStore.show({
      text: 'abc', rect: { left: 100, top: 100, right: 300, bottom: 130, width: 200, height: 30 },
      anchorKey: 'a1', turn: 0, kind: 'assistant-step', chatSelection: true,
    })
    assert.equal(quickNodes(renderTail(react, t.SelectionToolbar, {}).node).length, 3, '聊天里的选区不受这颗开关影响')
    for (const off of first.hooks.off.concat(card.hooks.off, card2.hooks.off)) off()
  } finally { store.restore() }
})

test('Excel 预览选区（mode=excel）不算会话页：默认不画那三枚图标', () => {
  const store = useTailStorage()
  try {
    const react = makeTailReact()
    const t = makeTailInstance(react)
    t.selectionStore.show({
      text: 'Sheet1!A1:C3', rect: { left: 100, top: 100, right: 300, bottom: 130, width: 200, height: 30 },
      filePath: '/notes/预算.xlsx', excel: { sheet: 'Sheet1', ref: 'A1:C3', kind: 'range' }, mode: 'excel',
    })
    const r = renderTail(react, t.SelectionToolbar, {})
    assert.ok(r.node && r.node.props.className === 'dshq-toolbar', 'Excel 选区照旧出气泡（能批注）')
    assert.equal(quickNodes(r.node).length, 0, 'Excel 预览不是会话页：不画图标')
    t.setQuickScopeChatOnly(false)
    assert.equal(quickNodes(renderTail(react, t.SelectionToolbar, {}).node).length, 3, '关掉开关后也给它三枚')
    for (const off of r.hooks.off) off()
  } finally { store.restore() }
})
test('会话页判定认的是宿主聊天流的行标记：过程行只有 data-chat-flow-kind（没有批注锚点键）也算会话页', () => {
  const f = selectionFixture()
  try {
    const bubble = f.select(f.processText)
    assert.equal(bubble.props.className, 'dshq-toolbar', '过程行里照旧出气泡')
    assert.equal(quickNodes(bubble).length, 3, '只有 flow-kind 标记也算会话页：三枚图标都在（判定不是只认批注锚点键）')
    // 同一份 DOM 里文档预览照旧不算会话页（两个方向各自稳）
    assert.equal(quickNodes(f.select(f.preview)).length, 0, '文档预览仍然不画图标')
  } finally { f.dispose() }
})

test('作用范围那颗开关：整行可点（点标题也能翻），点开关本体不会翻两次', () => {
  const store = useTailStorage()
  try {
    const react = makeTailReact()
    const t = makeTailInstance(react)
    const scopeRow = (card) => tailWalk(card).find((el) => el.type === 'div' && el.props.className === 'dshq-settings-row'
      && tailText(el).includes('只在会话页'))
    const card = renderTail(react, t.TailQuoteSettingsCard, { view: 'page' }).node
    const row = scopeRow(card)
    assert.ok(row && typeof row.props.onClick === 'function', '整行可点：点标题文字也能翻')
    row.props.onClick()
    assert.deepEqual(t.quickScopeSnapshot(), { chatOnly: false }, '点整行翻了')
    // 真浏览器里点完会重渲染，新那行的 onClick 拿到的是新值；桩里也必须重新渲染一次再点
    const cardB = renderTail(react, t.TailQuoteSettingsCard, { view: 'page' }).node
    scopeRow(cardB).props.onClick()
    assert.deepEqual(t.quickScopeSnapshot(), { chatOnly: true }, '重渲染后再点一次翻回来')
    // 开关本体要挡住冒泡：不然一次点击会被行接走再翻一次（点了等于没点）
    const card2 = renderTail(react, t.TailQuoteSettingsCard, { view: 'page' }).node
    const sw = tailSwitchNodes(scopeRow(card2)).find((el) => String(el.props['aria-label'] || '').includes('只在会话页'))
    assert.ok(sw, '开关本体带 role="switch"')
    let stopped = 0
    sw.props.onClick({ stopPropagation: () => { stopped += 1 } })
    assert.equal(stopped, 1, '开关本体必须 stopPropagation 一次')
    assert.deepEqual(t.quickScopeSnapshot(), { chatOnly: false }, '净效果只翻了一次')
    assert.deepEqual(JSON.parse(store.disk(t.QUICK_SCOPE_KEY)), { chatOnly: false }, '即时写盘')
  } finally { store.restore() }
})

test('会话页判定的两个方向都稳：只有锚点键的行也算；杂项与长在聊天流里的可编辑块都不算', () => {
  const f = selectionFixture()
  try {
    // 正向标记两个都认：宿主不保证 data-chat-flow-kind 与 data-chat-anchor-key 同时给
    const legacy = f.select(f.legacyText)
    assert.equal(legacy.props.className, 'dshq-toolbar', '只有锚点键的行照旧出气泡')
    assert.equal(quickNodes(legacy).length, 3, '只有 data-chat-anchor-key 也算会话页')
    // 聊天流与预览之外的杂项选区：反向判据（"不是预览就算会话"）会把它误判成会话页，正向判据不会
    const stray = f.select(f.strayText)
    assert.equal(stray.props.className, 'dshq-toolbar', '杂项选区照旧出气泡（批注与 ✕ 不受判定影响）')
    assert.equal(quickNodes(stray).length, 0, '聊天流之外的杂项不算会话页：图标不会到处画')
    // 长在聊天流里的可编辑预览块：可编辑区先挡住，不算会话页
    const inline = f.select(f.inlineText)
    assert.equal(inline.props.className, 'dshq-toolbar', '可编辑预览块里照旧出气泡')
    assert.equal(quickNodes(inline).length, 0, '长在聊天行里的可编辑区也不算会话页')
    // 关掉那颗开关后，判定不参与，三处都画
    f.setQuickScope(false)
    assert.equal(quickNodes(f.select(f.strayText)).length, 3, '关掉开关：杂项也画')
    assert.equal(quickNodes(f.select(f.inlineText)).length, 3, '关掉开关：可编辑块也画')
  } finally { f.dispose() }
})

test('选区快照也带会话页判定：气泡之外的消费方（诊断、插入引用）读到的是同一个值；收气泡后复位', () => {
  const store = useTailStorage()
  try {
    const react = makeTailReact()
    const t = makeTailInstance(react)
    const rect = { left: 10, top: 10, right: 60, bottom: 30, width: 50, height: 20 }
    t.selectionStore.show({ text: 'x', rect, anchorKey: 'k1', mode: 'text', chatSelection: true })
    assert.equal(t.selectionStore.snapshot().chatSelection, true, '聊天里的选区：快照里也是 true')
    // Excel / 预览那一路不传判定 → 快照必须是 false（保守）
    // 收气泡要把它复位：屏上那条已经没了，判定不能留到下一次选区
    t.selectionStore.hide()
    assert.equal(t.selectionStore.snapshot().chatSelection, false, '收气泡后复位，不留到下一次')
    t.selectionStore.show({ text: 'w', rect, anchorKey: 'k3', mode: 'text' })
    assert.equal(t.selectionStore.snapshot().chatSelection, false, '复位后下一次也不带上一次的残留')
    // 没传判定（Excel / 预览那一路）= false；脏值（字符串）也不算会话页
    t.selectionStore.show({ text: 'y', rect, filePath: '/a.md', mode: 'text' })
    assert.equal(t.selectionStore.snapshot().chatSelection, false, '没传判定 = false')
    t.selectionStore.show({ text: 'z', rect, anchorKey: 'k2', mode: 'text', chatSelection: 'yes' })
    assert.equal(t.selectionStore.snapshot().chatSelection, false, '脏值（字符串）不算会话页')
  } finally { store.restore() }
})


test('issue #11：回复指令写明「只对本条消息的批注」，旧措辞仍能剥、碎片仍认得出', () => {
  const entry = { turn: 1, role: 'assistant-step', quote: '原句', comment: '改一下', at: 1 }
  const zh = renderAnnotationBlock(entry, 1, { instruction: true })
  assert.ok(zh.includes('本条消息里的批注请按「Annotation 1：」「Annotation 2：」…逐条回应；没有批注的消息不要用 Annotation 格式'), zh)
  const zh2 = renderAnnotationBlock(entry, 2, { instruction: false })
  assert.equal(zh2.includes('Annotation 格式'), false)
  withTestLocale('en-US', () => {
    const en = renderAnnotationBlock(entry, 1, { instruction: true })
    assert.ok(en.includes('Reply to each annotation in this message'), en)
    assert.ok(en.includes('do not use the Annotation format in messages without annotations'), en)
  })
  const legacy = '【批注 1 · 第1轮 · DSH 回复（请按「Annotation 1：」「Annotation 2：」…逐条回应）】\n原句\n\n批注：改\n\n【批注 2 · 第2轮 · DSH 回复】\n第二句\n\n批注：改2'
  withTestLocale('zh-CN', () => {
    const out = renumberAnnotationsInDraft(legacy)
    assert.equal(out.split('Annotation 格式').length - 1, 1, out)
    assert.equal(out.includes('…逐条回应）'), false, out)
    assert.ok(out.includes('没有批注的消息不要用 Annotation 格式'), out)
  })
  assert.equal(looksLikeQuoteFragment('（本条消息里的批注请按「Annotation 1：」…'), true)
  assert.equal(looksLikeQuoteFragment('(Reply to each annotation in this message'), true)
})
