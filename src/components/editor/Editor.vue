<template>
  <div class="editor-wrapper">
    <div id="toolbar"></div>
    <div class="editor-body">
      <!-- 左侧目录大纲侧边栏 -->
      <aside v-show="outlineVisible" class="outline-panel">
        <div class="outline-header">目录</div>
        <div class="outline-list">
          <div
            v-for="item in outline"
            :key="item.nodeId"
            class="outline-item"
            :style="{ paddingLeft: 8 + (item.level - 1) * 14 + 'px' }"
            :title="item.text"
            @click="onOutlineClick(item)"
          >
            {{ item.text || '（空标题）' }}
          </div>
          <div v-if="!outline.length" class="outline-empty">暂无标题</div>
        </div>
      </aside>
      <div ref="container" class="editor-container" />
    </div>
    <!-- 底部状态栏 -->
    <footer class="statusbar">
      <img
        class="status-toggle"
        :class="{ active: outlineVisible }"
        @click="outlineVisible = !outlineVisible"
        :title="outlineVisible ? '隐藏目录' : '显示目录'"
        src="@/assets/imgs/ontline.svg"
        alt="目录"
      />
      <span class="status-item">字数：{{ wordCount }}</span>
      <!-- <span class="status-item">字符数：{{ charCount }}</span> -->
      <span class="status-item">第 {{ currentPage }} / {{ pageCount }} 页</span>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, shallowRef, computed } from 'vue'
import { SuperDoc, BlankDOCX } from 'superdoc'
import type { Editor, DocumentApi, ExportParams, DocumentMode, ProseMirrorJSON } from 'superdoc'
import 'superdoc/style.css'
import '@/fonts/styles.css'

/** editor.doc.insert() 的入参类型（等价于 superdoc 内部的 InsertInput） */
type InsertInput = Parameters<DocumentApi['insert']>[0]

interface Props {
  document?: string | File | Blob
  canEditHeaderFooter?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  canEditHeaderFooter: true,
})
const emit = defineEmits(['ready'])

const container = ref<HTMLDivElement>()
let superdoc: SuperDoc | null = null
let activeEditor = shallowRef<Editor | null>(null)

/** 编辑器是否就绪 */
const ready = ref(false)
/** 是否正在加载文档 */
const loading = ref(false)

/** 字数统计：中文字按字、英文按词，二者相加 */
const wordCount = ref(0)
/** 字符数（含空格与换行） */
const charCount = ref(0)
/** 当前文档总页数（来自分页引擎） */
const pageCount = ref(0)
/** 当前滚动所在页码（1-based） */
const currentPage = ref(1)
/** 目录侧边栏是否显示 */
const outlineVisible = ref(true)
/** 目录大纲数据：来自 editor.doc.info().outline */
const outline = ref<{ level: number; text: string; nodeId: string }[]>([])

const showHeaderEdit = computed(() => (props.canEditHeaderFooter ? '' : 'none !important'))

/**
 * 用 ProseMirror 文档建立 sdBlockId → textContent 映射，回填 info().outline 的空 text。
 * superdoc 的 info().outline 能正确识别标题的 nodeId / level，但 text 取不到（bug），
 * 故这里通过 nodeId 在文档树中找到对应节点，取其真实文本。
 * @param editor superdoc 的 activeEditor
 * @param infoOutline info().outline 返回的大纲数组
 */
const updateOutline = (
  editor: Editor,
  infoOutline?: { level: number; text: string; nodeId: string }[],
) => {
  const view = editor?.view
  if (!view) return
  // 建立 nodeId → 文本内容 映射
  // outline 的 nodeId 优先取 paraId（DOCX 原生 w14:paraId，hex 格式），
  // 其次取 sdBlockId（superdoc 运行时生成的 UUID），故两个属性都需作为 key 入表
  const textMap = new Map<string, string>()
  view.state.doc.descendants((node) => {
    const text = node.textContent || ''
    const paraId = node.attrs?.paraId
    const sdBlockId = node.attrs?.sdBlockId
    if (paraId && typeof paraId === 'string') textMap.set(paraId, text)
    if (sdBlockId && typeof sdBlockId === 'string') textMap.set(sdBlockId, text)
  })
  console.log('textMap', textMap)
  console.log('infoOutline', infoOutline)
  if (Array.isArray(infoOutline)) {
    outline.value = infoOutline.map((o) => ({
      level: o.level || 1,
      text: textMap.get(o.nodeId) || o.text || '（空标题）',
      nodeId: o.nodeId,
    }))
  }
}

/**
 * 统计字数：中文字符（含全角标点）逐字计数，英文单词按词计数，二者相加。
 * superdoc 内置 counts.words 按英文空格分词，中文无空格会被误算为 1 个词，
 * 故此处自行遍历 ProseMirror 文档文本统计。
 * @param editor superdoc 的 activeEditor
 * @returns 字数
 */
const countWords = (editor: Editor) => {
  const view = editor?.view
  if (!view) return 0
  const text = view.state.doc.textContent || ''
  // 匹配 CJK 字符（含全角标点）或英文单词，每个匹配项计 1
  const matches = text.match(
    /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff\u3000-\u303f\uff00-\uffef]|[a-zA-Z0-9]+/g,
  )
  return matches ? matches.length : 0
}

/**
 * 通过 superdoc 官方 Document API 获取实时统计。
 * editor.doc.info() 返回 { counts, outline, ... }，
 * counts 含 words / characters / pages 等。
 * 字数自行统计以修正中文按空格分词的 bug，其余沿用 superdoc。
 * @param editor superdoc 的 activeEditor
 */
const updateCounts = (editor: Editor) => {
  // editor.doc 是 getter，在 initialized 状态下访问即抛 InvalidStateError，
  // 可选链无法捕获 getter 异常，故整段用 try/catch 包裹
  try {
    if (!editor?.doc?.info) return
    const info = editor.doc.info()
    const counts = info?.counts
    // 字数：自行统计，修正 superdoc 中文按空格分词的 bug
    wordCount.value = countWords(editor)
    if (counts) {
      // charCount.value = counts.characters ?? 0
      // pages 可能不存在（分页未激活时），保留 pagination-update 事件单独更新
      if (typeof counts.pages === 'number') pageCount.value = counts.pages
    }
    // 目录大纲：用 info().outline 的 nodeId/level，配合 ProseMirror 回填 text
    updateOutline(editor, info?.outline)
  } catch {
    // editor 尚未 ready，忽略本次更新
  }
}

/**
 * 点击目录项，滚动定位到对应标题。
 * 使用 superdoc.scrollToElement(nodeId)，官方提供的按元素 ID 滚动 API。
 * @param item 目录项，含 nodeId
 */
const onOutlineClick = (item: { nodeId: string }) => {
  if (!superdoc) return
  try {
    superdoc.scrollToElement(item.nodeId)
  } catch (err) {
    console.error('定位失败:', err)
  }
}

/** 滚动容器与处理函数，用于销毁时清理 */
let scrollEl: HTMLElement | null = null
let scrollHandler: (() => void) | null = null
/** 右键菜单文本本地化 Observer，用于销毁时清理 */
let contextMenuObserver: MutationObserver | null = null

/**
 * 启动右键菜单硬编码英文文本的中文替换。
 * menuProvider 只能替换顶层菜单项 label，管不到"编辑表格"子弹层的表格操作项
 * 及模板内写死的搜索提示（Searching: / No matching commands）。
 * 这里用 MutationObserver 监听 document.body，检测 .context-menu（菜单本体）
 * 与 .generic-popover（编辑表格/插入表格等子弹层容器）出现后，遍历其文本节点，
 * 按 CONTEXT_MENU_TEXT_ZH 映射替换为中文。
 */
const setupContextMenuI18n = () => {
  // 遍历节点及其后代，替换命中的英文文本节点
  const translate = (root: Node) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        node.nodeValue && node.nodeValue.trim() in CONTEXT_MENU_TEXT_ZH
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_SKIP,
    })
    let textNode: Text | null
    while ((textNode = walker.nextNode() as Text | null)) {
      const key = textNode.nodeValue?.trim() ?? ''
      // 保留首尾空白，仅替换可见文本
      const leading = textNode.nodeValue?.match(/^\s*/)?.[0] ?? ''
      const trailing = textNode.nodeValue?.match(/\s*$/)?.[0] ?? ''
      textNode.nodeValue = leading + (CONTEXT_MENU_TEXT_ZH[key] ?? key) + trailing
    }
  }
  // 菜单本体与子弹层容器的选择器
  const MENU_SELECTOR = '.context-menu, .generic-popover'
  // 处理当前已存在的菜单容器
  document.querySelectorAll(MENU_SELECTOR).forEach(translate)
  // 监听后续动态出现的菜单容器及子弹层
  contextMenuObserver = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      mutation.addedNodes.forEach((node) => {
        if (node.nodeType !== Node.ELEMENT_NODE) return
        const el = node as HTMLElement
        // 节点本身命中选择器 → 翻译它；否则查找其子树命中的容器并翻译
        if (el.matches?.(MENU_SELECTOR)) {
          translate(el)
        } else {
          el.querySelectorAll?.(MENU_SELECTOR).forEach(translate)
        }
      })
    }
  })
  contextMenuObserver.observe(document.body, { childList: true, subtree: true })
}

/**
 * 查找编辑器滚动容器并监听 scroll，根据可见页 DOM 计算当前页码。
 * superdoc 未暴露滚动/当前页事件，故用 DOM 查询 + scroll 监听实现。
 */
const setupScrollListener = () => {
  if (!container.value) return
  // 滚动容器：superdoc 内部的 layout 元素
  scrollEl = container.value.querySelector('.editor-container') as HTMLElement
  if (!scrollEl) scrollEl = container.value
  scrollHandler = () => {
    if (!scrollEl || !container.value) return
    // 虚拟滚动下仅可见页存在于 DOM，不能再用 DOM 索引当页码；
    // 每页带 data-page-number（1-based）或 data-page-index（0-based）真实页码，据此判定
    const pages = Array.from(
      container.value.querySelectorAll('[data-page-number], [data-page-index]'),
    ) as HTMLElement[]
    if (pages.length === 0) return
    const containerTop = scrollEl.getBoundingClientRect().top
    // 读取真实页码（优先 data-page-number，回退 data-page-index + 1）
    const sorted = pages
      .map((p) => {
        const num = p.getAttribute('data-page-number')
        const idx = p.getAttribute('data-page-index')
        const pageNumber = num ? Number(num) : idx ? Number(idx) + 1 : 0
        return { pageNumber, rect: p.getBoundingClientRect() }
      })
      .filter((p) => p.pageNumber > 0)
      .sort((a, b) => a.pageNumber - b.pageNumber)
    if (sorted.length === 0) return
    // 当前页 = 视口顶部第一个可见页（页底部越过容器顶部的最小页码页）
    const visible = sorted.find((p) => p.rect.bottom > containerTop)
    const fallback = sorted[sorted.length - 1]!
    currentPage.value = visible ? visible.pageNumber : fallback.pageNumber
  }
  scrollEl.addEventListener('scroll', scrollHandler, { passive: true })
  scrollHandler()
}

/**
 * 插入内容到当前光标位置。
 * @param content 要插入的内容
 */
function insertContent(content: InsertInput) {
  if (!superdoc) return
  superdoc.activeEditor?.doc.insert(content)
  // superdoc.activeEditor?.commands.insertContent(content)
}

/**
 * 获取当前文档的 ProseMirror JSON 结构。
 * 该 JSON 保留完整文档结构，可通过 importJson 重新载入。
 * @returns ProseMirrorJSON 文档结构；编辑器未就绪时返回 null
 */
function getJson(): ProseMirrorJSON | null {
  if (!superdoc?.activeEditor) return null
  return superdoc.activeEditor.getJSON()
}

/** editor.doc.getHtml() 的入参类型（等价于 superdoc 内部的 GetHtmlInput） */
type GetHtmlInput = Parameters<DocumentApi['getHtml']>[0]

/**
 * 获取当前文档的 HTML 字符串。
 * @param input 可选，用于限定读取范围或控制列表嵌套行为
 * @returns HTML 字符串；编辑器未就绪时返回 null
 */
function getHtml(input?: GetHtmlInput): string | null {
  if (!superdoc?.activeEditor) return null
  return superdoc.activeEditor.doc.getHtml(input ?? {})
}

/**
 * 获取当前文档的文本内容。
 * @param input 可选，用于限定读取范围或控制列表嵌套行为
 * @returns 文本内容；编辑器未就绪时返回 null
 */
function getText(input?: GetHtmlInput): string | null {
  if (!superdoc?.activeEditor) return null
  return superdoc.activeEditor.doc.getText(input ?? {})
}

/**
 * 导出当前文档为 DOCX，默认触发浏览器下载。
 * @param params 导出参数；传 { triggerDownload: false } 可获取 Blob 而不下载
 * @returns 导出的 Blob；编辑器未就绪时返回 null
 */
async function exportDocx(params?: ExportParams): Promise<Blob | null> {
  if (!superdoc) return null
  return superdoc.export(params)
}

/**
 * 用 ProseMirror JSON 重新载入文档，替换当前编辑器内容。
 * @param json getJson() 返回的文档结构
 */
function importJson(json: object) {
  initEditor({ jsonOverride: json })
}

/**
 * 载入 DOCX 文件，替换当前编辑器内容。
 * @param file .docx 文件来源，可为 URL / File / Blob
 */
function importDocx(file: string | File | Blob) {
  initEditor({ document: file })
}

/** editor.doc.clearContent() 的入参类型（等价于 superdoc 内部的 ClearContentInput） */
type ClearContentInput = Parameters<DocumentApi['clearContent']>[0]
/** editor.doc.clearContent() 的返回类型（等价于 superdoc 内部的 Receipt） */
type ClearContentReceipt = ReturnType<DocumentApi['clearContent']>

/**
 * 清空文档所有内容，仅保留一个空段落。
 * @returns 操作回执；编辑器未就绪时返回 null
 */
function clear(input?: ClearContentInput): ClearContentReceipt | null {
  if (!superdoc?.activeEditor) return null
  return superdoc.activeEditor.doc.clearContent(input ?? {})
}

/**
 * 将文档默认字体（docDefaults）设置为宋体。
 * 通过 Document API 修改 docDefaults 的 run channel 字体，
 * 覆盖 ascii / hAnsi / 东亚 / 复杂脚本四个字符范围，替代内置 BlankDOCX 的 Arial。
 * @param editor superdoc 的 activeEditor
 */
function applyDefaultFont(editor: Editor) {
  try {
    editor.doc.styles.apply({
      target: { scope: 'docDefaults', channel: 'run' },
      patch: {
        fontFamily: {
          // ASCII 字符（英文字母/数字/半角标点）
          ascii: '宋体',
          // high-ANSI 字符
          hAnsi: '宋体',
          // 东亚字符（中文/日文/韩文）
          eastAsia: '宋体',
          // 复杂脚本
          cs: '宋体',
        },
      },
    })
  } catch (e) {
    // converter 未就绪时忽略，不影响编辑器正常使用
    console.warn('设置默认字体为宋体失败：', e)
  }
}

/**
 * 样式下拉中保留的段落样式 ID → 中文名 映射。
 * 仅显示正文与标题1～标题6，其余样式一律不显示。
 */
const STYLE_LABEL_MAP: Record<string, string> = {
  Normal: '正文',
  Heading1: '标题1',
  Heading2: '标题2',
  Heading3: '标题3',
  Heading4: '标题4',
  Heading5: '标题5',
  Heading6: '标题6',
}

/**
 * 右键菜单默认英文文案 → 中文映射。
 * superdoc 右键菜单无本地化配置入口，通过 menuProvider 按 item.id 替换 label。
 */
const CONTEXT_MENU_ZH: Record<string, string> = {
  cut: '剪切',
  copy: '复制',
  paste: '粘贴',
  'insert-link': '插入链接',
  'insert-table': '插入表格',
  'edit-table': '编辑表格',
  'cell-background': '单元格背景色',
  'update-table-of-contents': '更新目录',
  'track-changes-accept': '接受修订',
  'track-changes-reject': '拒绝修订',
  'list-restart-numbering': '重新编号',
  'list-continue-numbering': '继续编号',
  'list-decrease-indent': '减少缩进',
  'list-increase-indent': '增加缩进',
  'remove-section': '删除分节符',
  'insert-document-section': '创建分节符',
  'insert-text': '插入文本',
  'replace-text': '替换文本',
  'proofing-ignore': '忽略',
}

/**
 * 右键菜单内无法通过 menuProvider 接管的硬编码英文文本 → 中文映射。
 * 覆盖"编辑表格"子弹层的表格操作项，以及模板内写死的搜索提示。
 * 通过 MutationObserver 监听 .context-menu DOM 做文本替换。
 */
const CONTEXT_MENU_TEXT_ZH: Record<string, string> = {
  'Insert row above': '在上方插入行',
  'Insert row below': '在下方插入行',
  'Insert column left': '在左侧插入列',
  'Insert column right': '在右侧插入列',
  'Delete row': '删除行',
  'Delete column': '删除列',
  'Delete table': '删除表格',
  'Remove borders': '移除边框',
  'Merge cells': '合并单元格',
  'Split cell': '拆分单元格',
  'Fix tables': '修复表格',
  'Searching:': '搜索：',
  'No matching commands': '无匹配命令',
}

/**
 * 获取自定义样式下拉按钮的 toolbar item 引用。
 * customButtons 在 new SuperDoc 时传入，经 useToolbarItem 包装后存入 toolbarItems，
 * 通过 name 匹配找到自定义的 customLinkedStyles dropdown。
 * @returns 自定义样式 dropdown 的 ToolbarItem | null
 */
const getCustomStyleItem = (): Record<string, any> | null => {
  const items = (superdoc as any)?.toolbar?.toolbarItems
  if (!Array.isArray(items)) return null
  return items.find((item: any) => item.name?.value === 'customLinkedStyles') ?? null
}

/**
 * 从编辑器获取段落样式列表，仅保留正文与标题1～6，填充到自定义样式 dropdown。
 * 样式来源：editor.converter.linkedStyles（来自 DOCX word/styles.xml）。
 * @param editor superdoc 的 activeEditor
 */
const updateCustomStyleOptions = (editor: Editor) => {
  const item = getCustomStyleItem()
  if (!item) return
  const linkedStyles = (editor as any)?.converter?.linkedStyles
  if (!Array.isArray(linkedStyles)) return
  // 仅保留 STYLE_LABEL_MAP 中定义的样式，按映射顺序排列
  const styles = linkedStyles.filter(
    (s: any) => s.type === 'paragraph' && s.definition?.attrs && s.id in STYLE_LABEL_MAP,
  )
  item.nestedOptions.value = styles.map((s: any) => ({
    type: 'option',
    key: s.id,
    label: STYLE_LABEL_MAP[s.id],
  }))
}

/**
 * 根据当前光标所在段落的 styleId，更新自定义样式 dropdown 的 label 和选中态。
 * 段落节点的 styleId 存于 attrs.paragraphProperties.styleId；
 * Normal 或无样式时恢复默认标签。
 * @param editor superdoc 的 activeEditor
 */
const updateCustomStyleLabel = (editor: Editor) => {
  const item = getCustomStyleItem()
  if (!item) return
  const view = editor?.view
  if (!view) return
  // 当前光标所在段落节点
  const paragraphNode = view.state.selection.$from.parent
  const styleId = paragraphNode?.attrs?.paragraphProperties?.styleId
  if (!styleId || !STYLE_LABEL_MAP[styleId]) {
    item.label.value = '格式化文本'
    item.selectedValue.value = null
    return
  }
  item.label.value = STYLE_LABEL_MAP[styleId]
  item.selectedValue.value = styleId
}

/**
 * 初始化编辑器实例。
 * @param options.document 文档来源（URL / File / Blob），默认使用空白 DOCX
 * @param options.jsonOverride ProseMirror JSON，用于直接载入文档结构，绕过 DOCX 解析
 */
function initEditor(options?: { document?: string | File | Blob; jsonOverride?: object }) {
  if (!container.value) return

  // 销毁旧实例，避免重复挂载
  superdoc?.destroy()
  ready.value = false
  loading.value = true

  // 重置统计与目录
  wordCount.value = 0
  charCount.value = 0
  pageCount.value = 0
  currentPage.value = 1
  outline.value = []

  superdoc = new SuperDoc({
    selector: container.value,
    document: options?.document ?? BlankDOCX,
    // 通过 JSON 直接载入文档结构，绕过 DOCX 解析
    jsonOverride: options?.jsonOverride,
    toolbar: '#toolbar',
    modules: {
      // 禁用 superdoc 内置评论功能
      comments: false,
      // 右键菜单：通过 menuProvider 将默认英文菜单项替换为中文
      contextMenu: {
        menuProvider: (_ctx: unknown, sections: any[]) =>
          sections.map((section) => ({
            ...section,
            items: section.items.map((item: any) => ({
              ...item,
              label: CONTEXT_MENU_ZH[item.id] ?? item.label,
            })),
          })),
      },
      toolbar: {
        selector: '#toolbar',
        // 排除按钮：移除内置 documentMode 和 linkedStyles（用自定义 dropdown 替代）
        excludeItems: ['documentMode', 'linkedStyles'],
        // 自定义按钮：替代内置 linkedStyles 的样式下拉
        customButtons: [
          {
            type: 'dropdown',
            name: 'customLinkedStyles',
            // 点击选项时调用 editor.commands.setStyleById(argument)
            // dropdownValueKey: 'key' 使 argument = option.key（即样式 ID）
            command: 'setStyleById',
            dropdownValueKey: 'key',
            defaultLabel: '格式化文本',
            label: '格式化文本',
            hasCaret: true,
            tooltip: '样式',
            suppressActiveHighlight: true,
            isWide: true,
            style: { width: '140px' },
            // 初始为空，editor ready 后动态填充
            options: [],
          },
        ],
        texts: {
          undo: '撤销',
          redo: '重做',
          bold: '加粗',
          italic: '斜体',
          underline: '下划线',
          strikethrough: '删除线',
          clearFormatting: '清除格式',
          copyFormat: '格式刷',
          fontFamily: '字体',
          fontSize: '字号',
          color: '文字颜色',
          highlight: '文本高亮',
          textAlign: '文本对齐',
          bulletList: '项目符号',
          numberedList: '编号列表',
          indentLeft: '减少缩进',
          indentRight: '增加缩进',
          lineHeight: '行距',
          linkedStyles: '样式',
          link: '链接',
          image: '图片',
          table: '插入表格',
          tableOfContents: '目录',
          tableActions: '表格选项',
          addRowBefore: '在上方插入行',
          addRowAfter: '在下方插入行',
          addColumnBefore: '在左侧插入列',
          addColumnAfter: '在右侧插入列',
          deleteRow: '删除行',
          deleteColumn: '删除列',
          deleteTable: '删除表格',
          removeBorders: '移除边框',
          mergeCells: '合并单元格',
          splitCell: '拆分单元格',
          fixTables: '修复表格',
          search: '查找',
          zoom: '缩放',
          ruler: '显示或隐藏标尺',
          formattingMarks: '显示或隐藏格式标记',
          pageBreak: '插入分页符',
          formatText: '格式化文本',
          documentEditingMode: '编辑',
          documentSuggestingMode: '建议',
          documentViewingMode: '查看',
          documentEditingModeDescription: '直接编辑文档',
          documentSuggestingModeDescription: '编辑将作为建议',
          documentViewingModeDescription: '仅查看文档干净版本',
        },
        fonts: [
          { label: '宋体', key: '宋体, SimSun' },
          { label: '仿宋', key: '仿宋, FangSong' },
          { label: '楷体', key: '楷体, KaiTi_GB2312' },
          { label: '黑体', key: '黑体, SimHei' },
          { label: '小标宋', key: '小标宋, XiaoBiaoSong' },
          { label: '仿宋_GB2312', key: '仿宋_GB2312, FangSong_GB2312' },
          { label: 'Arial', key: 'Arial, sans-serif' },
          { label: 'Times New Roman', key: 'Times New Roman, serif' },
          { label: 'Calibri', key: 'Calibri, sans-serif' },
        ],
      },
    },
  })
  superdoc.on('ready', () => {
    ready.value = true
    loading.value = false
    activeEditor.value = superdoc!.activeEditor
    // 新建空白文档时，将默认字体设置为宋体（替代内置 BlankDOCX 的 Arial）
    if (!options?.document && !options?.jsonOverride) {
      applyDefaultFont(superdoc!.activeEditor!)
    }
    // 就绪后立即计算一次字数与目录
    updateCounts(superdoc!.activeEditor!)
    // 填充自定义样式下拉选项并更新当前样式 label
    updateCustomStyleOptions(superdoc!.activeEditor!)
    updateCustomStyleLabel(superdoc!.activeEditor!)
    // 启动右键菜单子弹层/硬编码文本的中文替换
    setupContextMenuI18n()
    // 注册 editor 级 paginationUpdate 事件，更新总页数
    const editor = superdoc!.activeEditor
    if (editor?.on) {
      editor.on('paginationUpdate', (payload) => {
        if (typeof payload?.pages === 'number') pageCount.value = payload.pages
      })
    }
    // 监听滚动容器，实时更新当前页码
    setupScrollListener()
    emit('ready')
  })

  // 文档内容变化时更新字数与目录
  superdoc.on('editor-update', (payload) => {
    updateCounts(payload.editor!)
    // 更新自定义样式下拉的当前样式 label
    updateCustomStyleLabel(payload.editor!)
  })

  // 分页变化时更新总页数
  superdoc.on('pagination-update', (payload) => {
    pageCount.value = payload?.totalPages ?? 0
  })
}

onMounted(() => {
  if (!container.value) return
  initEditor()
})

onBeforeUnmount(() => {
  if (scrollEl && scrollHandler) scrollEl.removeEventListener('scroll', scrollHandler)
  contextMenuObserver?.disconnect()
  contextMenuObserver = null
  superdoc?.destroy()
})

defineExpose({
  insertContent,
  activeEditor,
  getJson,
  getHtml,
  getText,
  exportDocx,
  importJson,
  importDocx,
  clear,
})
</script>

<style scoped lang="scss">
.editor-wrapper {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  padding-bottom: 30px;
  .editor-body {
    position: relative;
    flex: 1;
    height: 0;
  }
  .editor-container {
    height: 100%;
    border: 1px solid #e2e8f0;
    overflow: auto;
    :deep(.superdoc) {
      justify-content: center;
    }
    /* 隐藏页眉页脚的“双击编辑”hover 提示与遮罩 */
    :deep(.presentation-editor__hover-tooltip),
    :deep(.presentation-editor__hover-overlay) {
      display: v-bind(showHeaderEdit);
    }
    :deep(.presentation-editor__hover-tooltip) {
      // 隐藏 superdoc 写入的英文文本节点
      font-size: 0 !important;
      // 用伪元素显示中文提示
      &::after {
        content: '双击编辑页眉/页脚';
        font-size: 12px !important; // 需与原 tooltip 字号一致，按实际调整
      }
    }
  }
  /* 左侧目录侧边栏 */
  .outline-panel {
    position: absolute;
    top: 0;
    left: 0;
    z-index: 1;
    height: 100%;
    flex-shrink: 0;
    width: 240px;
    display: flex;
    flex-direction: column;
    background: #fff;
    border-right: 1px solid #e5e4e7;
    overflow: hidden;
    .outline-header {
      flex-shrink: 0;
      height: 36px;
      line-height: 36px;
      padding: 0 14px;
      font-size: 13px;
      font-weight: 600;
      color: #1f2329;
      border-bottom: 1px solid #f0eef3;
      background: #faf9fc;
    }

    .outline-list {
      flex: 1 1 auto;
      overflow-y: auto;
      padding: 6px 0;
    }

    .outline-item {
      padding: 6px 14px;
      font-size: 13px;
      color: #4b4658;
      cursor: pointer;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      border-left: 2px solid transparent;
      transition: all 0.12s ease;
    }

    .outline-item:hover {
      background: #f5f3fb;
      color: #aa3bff;
      border-left-color: #aa3bff;
    }

    .outline-empty {
      padding: 20px 14px;
      font-size: 12px;
      color: #b0a8be;
      text-align: center;
    }
  }

  /* 底部状态栏 */
  .statusbar {
    position: absolute;
    bottom: 0;
    left: 0;
    width: 100%;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 24px;
    height: 30px;
    padding: 0 16px;
    background: #fff;
    border-top: 1px solid #e5e4e7;
    font-size: 12px;
    color: #6b6375;
    .status-item {
      white-space: nowrap;
    }

    /* 状态栏目录开关按钮 */
    .status-toggle {
      cursor: pointer;
      transition: all 0.12s ease;
    }

    .status-toggle:hover {
      opacity: 0.6;
    }
  }
}
</style>
