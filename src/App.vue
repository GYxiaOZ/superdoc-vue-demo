<template>
  <div class="app-wrapper">
    <div class="nav">
      <button class="btn" @click="goTo('superdoc')">Superdoc Demo</button>
      <button class="btn" @click="goTo('umo')">UmoEditor Demo</button>
    </div>
    <router-view class="route-view" />
  </div>
</template>

<script setup lang="ts">
import { useRouter } from 'vue-router'

const router = useRouter()

/**
 * 跳转到指定路由。
 * @param name 路由名称
 */
const goTo = (name: 'superdoc' | 'umo') => {
  router.push({ name })
}
</script>

<style scoped lang="scss">
.app-wrapper {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  .nav {
    display: flex;
    gap: 8px;
    padding: 8px;
  }
  .route-view {
    flex: 1;
    height: 0;
  }
}
</style>
