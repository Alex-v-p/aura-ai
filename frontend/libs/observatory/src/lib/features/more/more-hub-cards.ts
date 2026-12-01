import { Boxes, ChartLine, FlaskConical, GitCompare, HardDrive, History, LayoutDashboard, Workflow, type IconNode } from 'lucide';

/** The eight More cards (OBS-M-01). Copy matches what each page really does. */
export type MoreHubCard = {
  readonly id: string;
  readonly title: string;
  readonly route: string;
  readonly description: string;
  readonly includes: string;
  readonly was: string;
  readonly icon: IconNode;
};

export const MORE_HUB_CARDS: ReadonlyArray<MoreHubCard> = [
  {
    id: 'charts',
    title: 'Activity charts',
    route: '/more/charts',
    description: 'Answers, failures, speed and words written over time, split by model service or part of Aura.',
    includes: 'Chart options · saved views',
    was: 'Analytics, saved queries',
    icon: ChartLine,
  },
  {
    id: 'compare',
    title: 'Compare two runs',
    route: '/more/compare',
    description: 'Put two answers side by side to see which step was slower or different.',
    includes: 'Also opens from "Compare with a good run"',
    was: 'Compare',
    icon: GitCompare,
  },
  {
    id: 'replay',
    title: 'Replay a chat',
    route: '/more/replay',
    description: 'Step through one chat turn by turn: each answer, model call, tool use and approval, with timing, tokens and cost.',
    includes: 'Recent chats from the last 7 days · links to each run',
    was: 'New',
    icon: History,
  },
  {
    id: 'experiments',
    title: 'Experiments and baselines',
    route: '/more/experiments',
    description: 'Try a change against a known-good version before you switch, and manage the test questions.',
    includes: 'Baselines · judges and calibration · datasets · human reviews',
    was: 'Experiments, plus the advanced parts of Evaluations',
    icon: FlaskConical,
  },
  {
    id: 'alerts',
    title: 'Alerts and dashboards',
    route: '/more/alerts',
    description: 'Build your own dashboards, see which alerts you paused and keep notes.',
    includes: 'Dashboards · quiet periods · notes',
    was: 'Operations (setup part; live alerts are in Problems)',
    icon: LayoutDashboard,
  },
  {
    id: 'parts',
    title: 'Parts of Aura',
    route: '/more/parts',
    description: 'The pieces Aura is made of, which version is running and how they connect.',
    includes: 'Health per part · versions · how parts connect',
    was: 'Components',
    icon: Boxes,
  },
  {
    id: 'automations',
    title: 'Automations',
    route: '/more/automations',
    description: 'How workflows ran: steps, waits and failures. Stuck or failed runs also show in Problems.',
    includes: 'Across all workflows · per-run links to Problems',
    was: 'Workflows',
    icon: Workflow,
  },
  {
    id: 'storage',
    title: 'Storage and cleanup',
    route: '/more/storage',
    description: 'Delete old records to free space. Always asks you to type to confirm.',
    includes: 'Delete before a date · delete everything',
    was: 'Retention',
    icon: HardDrive,
  },
];
