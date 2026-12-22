/**
 * 数据模型：内容层解析后的结构。
 * 这里只有类型，没有逻辑；解析器在 parse/ 下，索引在 server/index.ts。
 */

export interface DomainDef {
  label: string;
  report?: boolean;
}

export interface Config {
  domains: Record<string, DomainDef>;
  types: Record<string, string>;
  taskNodeTypes: string[];
  status: Record<string, string[]>;
  projects: string[];
  repos: Record<string, string>;
}

export type Domain = string; // 归属于 config.domains 的键，或 'other'

export interface LinkRef {
  href: string;
  text: string;
  kind: 'local' | 'repo' | 'external' | 'attachment' | 'anchor';
  repo?: string;
  /** 仓库内路径（local / repo / attachment），或原样的外部地址 */
  path: string;
  /** 旧写法：/home/... 或 file:// */
  absolute: boolean;
  exists?: boolean;
  line: number;
}

export interface SummarySection {
  head: string;
  body: string;
}

export interface Entry {
  time: string;
  /** 标题行，已去掉时间和列表符号 */
  title: string;
  tags: string[];
  domain: Domain;
  types: string[];
  children: Entry[];
  line: number;
  /** 缩进宽度，子要点默认 4 */
  indent: number;
  /** 在流水里的层级：根条目 0，子要点逐层加一 */
  depth: number;
}

export interface Day {
  kind: 'day';
  path: string;
  date: string;
  weekday: string;
  title: string;
  summary: SummarySection[];
  entries: Entry[];
  flat: Entry[];
  links: LinkRef[];
}

export type TaskNodeType = string;

export interface TaskNode {
  date: string;
  time: string;
  type: TaskNodeType | '';
  text: string;
  line: number;
}

export interface Pending {
  id: string;
  text: string;
  line: number;
}

export interface Subtask {
  text: string;
  checkbox: boolean;
  doneAt: string;
  children: Subtask[];
  notes: string[];
  line: number;
  total: number;
  done: number;
  complete: boolean;
}

export interface Task {
  kind: 'task';
  path: string;
  id: string;
  title: string;
  status: string;
  project: string;
  due: string;
  created: string;
  updated: string;
  tags: string[];
  background: string;
  nodes: TaskNode[];
  pending: Pending[];
  subtasks: Subtask[];
  progress: { done: number; total: number };
  next: { text: string; parent: string }[];
  links: LinkRef[];
  frontmatter: Record<string, unknown>;
  body: string;
}

export interface Knowledge {
  text: string;
  done: boolean;
  skipped: boolean;
  notes: string;
  resources: { text: string; done: boolean; skipped: boolean }[];
  line: number;
}

export interface RoadmapStep {
  index: number;
  order: number;
  title: string;
  nodes: Knowledge[];
  notes: string;
  line: number;
  total: number;
  done: number;
  complete: boolean;
  state: 'done' | 'current' | 'locked' | 'unplanned';
}

export interface Roadmap {
  kind: 'roadmap';
  path: string;
  title: string;
  created: string;
  updated: string;
  tags: string[];
  intro: string;
  steps: RoadmapStep[];
  extras: { title: string; body: string }[];
  progress: RoadmapProgress;
  links: LinkRef[];
  frontmatter: Record<string, unknown>;
  body: string;
}

export interface RoadmapProgress {
  done: number;
  total: number;
  stepsDone: number;
  stepsTotal: number;
  steps: { done: number; total: number; state: string }[];
}

export interface Weekly {
  kind: 'weekly';
  path: string;
  title: string;
  status: string;
  created: string;
  updated: string;
  tags: string[];
  focus: string;
  progress: { done: number; total: number };
  links: LinkRef[];
  frontmatter: Record<string, unknown>;
  body: string;
}

export interface Note {
  kind: 'note';
  path: string;
  title: string;
  roadmap: string;
  step: number | null;
  source: string;
  author: string;
  category: string;
  areas: string[];
  projects: string[];
  created: string;
  updated: string;
  tags: string[];
  links: LinkRef[];
  frontmatter: Record<string, unknown>;
  body: string;
}

export interface Issue {
  kind: 'issue';
  path: string;
  title: string;
  status: string;
  task: string;
  date: string;
  created: string;
  updated: string;
  tags: string[];
  links: LinkRef[];
  frontmatter: Record<string, unknown>;
  body: string;
}

export interface Report {
  kind: 'report';
  path: string;
  title: string;
  period: string;
  level: 'weekly' | 'monthly' | 'other';
  created: string;
  updated: string;
  tags: string[];
  links: LinkRef[];
  frontmatter: Record<string, unknown>;
  body: string;
}

export interface Doc {
  kind: 'doc';
  path: string;
  title: string;
  links: LinkRef[];
  frontmatter: Record<string, unknown>;
  body: string;
}

export type ParsedDoc = Day | Task | Roadmap | Weekly | Note | Issue | Report | Doc;

export type ContentDoc = Exclude<ParsedDoc, Day>;

export interface Problem {
  file: string;
  line: number;
  rule: string;
  level: 'error' | 'warn';
  message: string;
}
