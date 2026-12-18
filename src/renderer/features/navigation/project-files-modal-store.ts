import { create } from "zustand";

/**
 * ProjectFilesModal 的全局打开状态——从 ProjectRail 的 useState 提升而来，
 * 让右侧栏“+”菜单等跨组件入口可以直接 getState().open() 唤起弹窗。
 */
type ProjectFilesModalStoreState = {
  isOpen: boolean;
  open: () => void;
  close: () => void;
};

export const useProjectFilesModalStore = create<ProjectFilesModalStoreState>(
  (set) => ({
    isOpen: false,
    open: () => set({ isOpen: true }),
    close: () => set({ isOpen: false }),
  }),
);
