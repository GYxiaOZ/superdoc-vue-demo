<template>
  <div class="app-wrapper">
    <div>
      <button
        class="btn"
        :class="{ 'btn-streaming': streaming }"
        :disabled="loading"
        @click="toggleStream"
      >
        {{ streaming ? '停止' : '流式渲染' }}
      </button>
      <button class="btn" @click="onImportDocx">导入 docx</button>
      <button class="btn" @click="onExportDocx">导出 docx</button>
      <button class="btn" @click="onGetJson">获取 json</button>
      <button class="btn" @click="onImportJson">导入 json</button>
      <button class="btn" @click="onGetHtml">获取 html</button>
      <button class="btn" @click="onImportHtml">导入 html</button>
      <button class="btn" @click="onClear">清空文档</button>
      <!-- 隐藏的文件选择框，由"导入 docx"按钮触发 -->
      <input
        ref="fileInput"
        type="file"
        accept=".docx"
        style="display: none"
        @change="onFileChange"
      />
    </div>
    <div class="test-wrap">
      <Editor ref="editorRef" @ready="onReady" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import Editor from '@/components/editor/Editor.vue'
import mockData from '@/mock/xxx.js'
import htmlText from '@/mock/html.js'
import jsonText from '@/mock/json.js'

const editorRef = ref<typeof Editor>()

const loading = ref(true)
/** 流式渲染是否进行中 */
const streaming = ref(false)
/** 流式渲染定时器句柄 */
let streamTimer: ReturnType<typeof setTimeout> | null = null
/** 流式渲染每块之间的间隔（毫秒） */
const STREAM_INTERVAL = 350

const onReady = () => {
  loading.value = false
}

/**
 * 将 markdown 按固定字符数切分，用于模拟逐段流式输出。
 * @param md 原始 markdown 字符串
 * @param size 每段字符数（默认 100）
 * @returns 字符段数组
 */
const splitMarkdownChunks = (md: string, size = 800): string[] => {
  const result: string[] = []
  for (let i = 0; i < md.length; i += size) {
    result.push(md.slice(i, i + size))
  }
  return result
}

/** 停止流式渲染 */
const stopStream = () => {
  if (streamTimer !== null) {
    clearTimeout(streamTimer)
    streamTimer = null
  }
  streaming.value = false
}

/**
 * 启动流式渲染：重建空白编辑器，编辑器就绪后逐块插入 markdown 内容，
 * 模拟 AI 逐段输出的效果。
 */
const startStreamRender = () => {
  stopStream()
  streaming.value = true
  const chunks = splitMarkdownChunks(mockData.data)
  let i = 0
  // 累积已输出的完整 markdown，每次用它整体重建文档
  // 这样表格等跨段语法始终保持完整，不会因截断丢样式
  let accumulated = ''
  const tick = () => {
    if (!streaming.value || !editorRef.value) {
      streaming.value = false
      return
    }
    if (i >= chunks.length) {
      streaming.value = false
      return
    }
    const editor = editorRef.value.activeEditor
    accumulated += chunks[i]
    // superdoc.focus()
    // 用 ProseMirror 直接把文档重置为空白段落，避免依赖不存在的 clearDocument
    const view = (editor as any).view
    if (view) {
      const { doc, schema } = view.state
      const emptyDoc = (schema as any).topNodeType.createAndFill()
      if (emptyDoc) view.dispatch(view.state.tr.replaceWith(0, doc.content.size, emptyDoc))
    }
    editorRef.value.insertContent({
      type: 'markdown',
      value: accumulated,
    })
    // 插入累积的完整 markdown，保证表格/标题等语法完整
    // ;(editor.commands as any).insertContent(accumulated, {
    //   contentType: 'markdown',
    // })
    i++
    streamTimer = setTimeout(tick, STREAM_INTERVAL)
  }
  tick()
}

/** 切换流式渲染（进行中则停止，否则启动） */
const toggleStream = () => {
  if (streaming.value) stopStream()
  else startStreamRender()
}

/** 隐藏的文件输入元素，用于触发 .docx 选择 */
const fileInput = ref<HTMLInputElement>()

/**
 * 点击"导入 docx"按钮，触发隐藏 <input type="file"> 的点击。
 */
const onImportDocx = () => {
  fileInput.value?.click()
}

/**
 * 选择 .docx 文件后载入编辑器。
 * @param e 文件选择事件
 */
const onFileChange = (e: Event) => {
  const target = e.target as HTMLInputElement
  const file = target.files?.[0]
  if (!file) return
  editorRef.value?.importDocx(file)
  // 重置 input，使同一文件可再次选择
  target.value = ''
}

/**
 * 导出当前文档为 docx，触发浏览器下载。
 */
const onExportDocx = () => {
  editorRef.value?.exportDocx()
}

/**
 * 获取当前文档 JSON 并在控制台打印。
 */
const onGetJson = () => {
  const json = editorRef.value?.getJson()
  console.log('document json:', json)
}

/**
 * 获取当前文档 HTML 并在控制台打印。
 */
const onGetHtml = () => {
  const html = editorRef.value?.getHtml()
  console.log('document html:', html)
}

const onImportJson = () => {
  editorRef.value?.importJson(jsonText)
}

/**
 * 导入当前文档 HTML 并在控制台打印。
 */
const onImportHtml = () => {
  // const html = editorRef.value?.getHtml()
  editorRef.value?.insertContent({
    type: 'html',
    value: htmlText,
  })
}

const onClear = () => {
  editorRef.value?.clear()
}
</script>

<style scoped lang="scss">
.app-wrapper {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  .test-wrap {
    flex: 1;
    height: 0;
    width: 100%;
    // height: 100%;
  }
}
</style>
