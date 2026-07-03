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
      <button class="btn" @click="onClear">清空文档</button>
    </div>
    <div class="test-wrap">
      <!-- Umo Editor：基于 Vue3 + Tiptap 的文档编辑器 -->
      <umo-editor
        ref="editorRef"
        v-bind="options"
        @created="onCreated"
        @file-upload="onFileUpload"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onBeforeUnmount } from 'vue'
import { UmoEditor } from '@umoteam/editor'
import { marked } from 'marked'
import '@umoteam/editor/style'
import mockData from '../mock/xxx.js'

/** Umo Editor 组件 ref，用于调用 setContent 等方法 */
const editorRef = ref<InstanceType<typeof UmoEditor>>()

/** 编辑器是否就绪（未就绪时禁用流式渲染按钮） */
const loading = ref(true)
/** 流式渲染是否进行中 */
const streaming = ref(false)
/** 流式渲染定时器句柄 */
let streamTimer: ReturnType<typeof setTimeout> | null = null
/** 流式渲染每块之间的间隔（毫秒） */
const STREAM_INTERVAL = 500

/** Umo Editor 配置项 */
const options = ref({
  // 显示语言
  locale: 'zh-CN',
  // 主题
  theme: 'light',
  // 外观（v10 新增）
  skin: 'default',
  // 文档相关配置
  document: {
    // 开启 Markdown 语法支持
    enableMarkdown: false,
    autoSave: { enabled: false },
  },
  page: {
    // 不显示换行符
    showBreakMarks: false,
  },
  dicts: {
    fonts: [
      {
        label: { en_US: 'Default Font', zh_CN: '默认字体' },
        value: null,
      },
      {
        label: { en_US: 'SimSun', zh_CN: '宋体' },
        value: '宋体',
        url: '/fonts/SongTi.ttf',
        format: 'truetype',
      },
      {
        label: { en_US: 'SimHei', zh_CN: '黑体' },
        value: '黑体',
        url: '/fonts/SimHei.otf',
        format: 'opentype',
      },
      {
        label: { en_US: 'KaiTi', zh_CN: '楷体' },
        value: '楷体',
        url: '/fonts/KaiTi.ttf',
        format: 'truetype',
      },
      {
        label: {
          en_US: 'KaiTi GB2312',
          zh_CN: '楷体_GB2312',
        },
        value: '楷体_GB2312',
        url: '/fonts/KaiTi_GB2312.ttf',
        format: 'truetype',
      },
      {
        label: { en_US: 'Fangsong', zh_CN: '仿宋' },
        value: '仿宋',
        url: '/fonts/FangSong.ttf',
        format: 'truetype',
      },
      {
        label: {
          en_US: 'Fangsong GB2312',
          zh_CN: '仿宋_GB2312',
        },
        value: '仿宋_GB2312',
        url: '/fonts/FangSong_GB2312.woff2',
        format: 'woff2',
      },
      {
        label: {
          en_US: 'FZ Xiaobiao Song',
          zh_CN: '方正小标宋',
        },
        value: '方正小标宋',
        url: '/fonts/XiaoBiaoSong.woff2',
        format: 'woff2',
      },
      {
        label: { en_US: 'Noto Serif SC', zh_CN: '思源宋体' },
        value: '思源宋体',
        url: '/fonts/SourceHanSerifCN-Regular.otf',
        format: 'opentype',
      },
      {
        label: {
          en_US: 'Microsoft Yahei',
          zh_CN: '微软雅黑',
        },
        value: 'Microsoft Yahei',
      },
      {
        label: { en_US: 'PingFang SC', zh_CN: '苹方' },
        value: 'PingFang SC',
      },
      { label: 'Arial', value: 'Arial' },
      { label: 'Times New Roman', value: 'Times New Roman' },
      { label: 'Verdana', value: 'Verdana' },
      { label: 'Helvetica', value: 'Helvetica' },
      { label: 'Calibri', value: 'Calibri' },
      { label: 'Cambria', value: 'Cambria' },
      { label: 'Tahoma', value: 'Tahoma' },
      { label: 'Georgia', value: 'Georgia' },
      { label: 'Comic Sans MS', value: 'Comic Sans MS' },
      { label: 'Impact', value: 'Impact' },
    ],
  },
  disableExtensions: ['video', 'audio', 'file', 'share', 'embed'],
  // importWord: true,
  toolbar: {
    showSaveLabel: false,
    menus: ['base', 'insert', 'table', 'page', 'view', 'export'],
  },
})

const onFileUpload = async (file: File) => {
  try {
    const base64 = await convertFileToBase64(file)
    return {
      id: 0,
      url: base64,
    }
  } catch (error) {
    console.error('文件上传失败:', error)
    // ElMessage.error('文件上传失败，请重试')
  }
}

const convertFileToBase64 = (file: File) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = (e) => {
      const base64 = e.target!.result
      resolve(base64)
    }
    reader.onerror = (e) => reject(e)
    reader.readAsDataURL(file) // 读取为base64
  })
}

/** 编辑器创建完成，标记为就绪 */
const onCreated = () => {
  loading.value = false
}

/**
 * 将 markdown 按固定字符数切分，用于模拟逐段流式输出。
 * @param md 原始 markdown 字符串
 * @param size 每段字符数（默认 800）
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
 * 启动流式渲染：清空编辑器后逐块累积 markdown，每次用累积的完整 markdown
 * 重建文档，模拟 AI 逐段输出的效果。
 * Umo Editor 的 setContent 接受 HTML，故先用 marked 将 markdown 转为 HTML，
 * 再整体替换文档内容，保证表格/标题等跨段语法始终完整。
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
    accumulated += chunks[i]
    // markdown → HTML，整体替换文档内容
    const html = marked.parse(accumulated, { async: false }) as string
    // 禁用 focus 与 scrollIntoView：setContent 默认会 focus("start") 并
    // scrollIntoView，在分页模式下会与异步分页互相干扰，导致页面在顶/底
    // 之间来回跳动。这里关闭 focus 与滚动，保持当前滚动位置不抖动。
    editorRef.value.setContent(html, {
      emitUpdate: false,
      focusPosition: 'end',
      focusOptions: { scrollIntoView: true },
    })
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

/** 清空文档内容 */
const onClear = () => {
  editorRef.value?.setContent('')
}

onBeforeUnmount(() => {
  stopStream()
})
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
  }
}
</style>
