import { createRouter, createWebHistory } from 'vue-router'
import type { RouteRecordRaw } from 'vue-router'

/** 路由表 */
const routes: RouteRecordRaw[] = [
  {
    path: '/',
    redirect: '/superdoc',
  },
  {
    path: '/umo',
    name: 'umo',
    component: () => import('../demo/DemoUmo.vue'),
  },
  {
    path: '/superdoc',
    name: 'superdoc',
    component: () => import('../demo/DemoSuperdoc.vue'),
  },
]

const router = createRouter({
  history: createWebHistory(),
  routes,
})

export default router
