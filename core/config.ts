import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import type { Config } from './model.ts';

const domainSchema = z.object({
  label: z.string(),
  report: z.boolean().optional(),
});

export const configSchema = z.object({
  domains: z.record(z.string(), domainSchema),
  types: z.record(z.string(), z.string()),
  taskNodeTypes: z.array(z.string()).default([]),
  status: z.record(z.string(), z.array(z.string())).default({}),
  projects: z.array(z.string()).default([]),
  repos: z.record(z.string(), z.string()).default({}),
});

export const CONFIG_FILE = 'log.config.yaml';

/** 解析配置文本；格式错误时抛错，错误信息带字段路径。 */
export function parseConfig(text: string): Config {
  const raw = parseYaml(text) ?? {};
  const parsed = configSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `${CONFIG_FILE} 格式不对：${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`,
    );
  }
  return parsed.data;
}

/** 读仓库根的 log.config.yaml，repos 里的 ~ 展开成当前用户目录，相对路径按仓库根解析。 */
export async function loadConfig(root: string): Promise<Config> {
  const file = path.join(root, CONFIG_FILE);
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    throw new Error(`找不到 ${file}`);
  }
  const config = parseConfig(text);
  const home = process.env.HOME ?? '';
  const repos: Record<string, string> = {};
  for (const [name, target] of Object.entries(config.repos)) {
    const expanded = expandHome(target, home);
    repos[name] = path.isAbsolute(expanded) ? expanded : path.resolve(root, expanded);
  }
  return { ...config, repos };
}

export function expandHome(target: string, home = process.env.HOME ?? ''): string {
  if (target === '~') return home;
  if (target.startsWith('~/')) return path.join(home, target.slice(2));
  return target;
}

/** 归属的键，顺序即页面显示顺序 */
export const domainKeys = (config: Config): string[] => Object.keys(config.domains);

/** 进总结的归属 */
export const reportDomains = (config: Config): string[] =>
  Object.entries(config.domains)
    .filter(([, def]) => def.report)
    .map(([key]) => key);
