import { CircleCheck, Heart, LayoutGrid, TriangleAlert, type IconNode } from 'lucide';

export type ObsShellTabId = 'health' | 'problems' | 'quality' | 'more';

export interface ObsShellTab {
  readonly id: ObsShellTabId;
  readonly label: string;
  readonly route: string;
  readonly icon: IconNode;
}

/** The four top tabs (design summary section 5). The header and the phone bottom bar share them. */
export const OBS_SHELL_TABS: readonly ObsShellTab[] = [
  { id: 'health', label: 'Health', route: '/health', icon: Heart },
  { id: 'problems', label: 'Problems', route: '/problems', icon: TriangleAlert },
  { id: 'quality', label: 'Quality', route: '/quality', icon: CircleCheck },
  { id: 'more', label: 'More', route: '/more', icon: LayoutGrid },
];

/** Accessible name of a tab: the Problems count is spoken as words, not a bare number. */
export function obsTabLabel(tab: ObsShellTab, problemsCount: number | null | undefined): string {
  if (tab.id !== 'problems' || !problemsCount || problemsCount <= 0) return tab.label;
  return `Problems, ${problemsCount} failed today`;
}
