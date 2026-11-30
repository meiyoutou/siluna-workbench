import { create } from 'zustand'
import { INITIAL_UPDATE_STATE, updateReducer, type UpdateEvent, type UpdateState } from './appUpdate'

interface UpdateStore extends UpdateState {
  dialogOpen: boolean
  setDialogOpen: (open: boolean) => void
  dispatch: (event: UpdateEvent) => void
}

/** 更新状态放在全局：侧栏版本入口、移动端顶栏与设置·关于页共用同一份，支持后台静默下载与任意入口唤起 */
export const useAppUpdateStore = create<UpdateStore>((set) => ({
  ...INITIAL_UPDATE_STATE,
  dialogOpen: false,
  setDialogOpen: (open) => set({ dialogOpen: open }),
  dispatch: (event) => set((state) => ({ ...state, ...updateReducer(state, event) })),
}))
