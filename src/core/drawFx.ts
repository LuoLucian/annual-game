import { ref } from 'vue'

/** 抽取动画进行中时，顶部「剩余金额」轨道先显示占位，等 12 个金额飞入后再替换为最终金额 */
export const railRevealHold = ref(false)
