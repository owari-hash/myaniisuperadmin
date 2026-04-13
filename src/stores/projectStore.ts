import { create } from "zustand";

type ProjectState = {
  selectedProjectName: string | null;
  setSelectedProjectName: (name: string | null) => void;
};

export const useProjectStore = create<ProjectState>((set) => ({
  selectedProjectName: null,
  setSelectedProjectName: (name) => set({ selectedProjectName: name }),
}));
