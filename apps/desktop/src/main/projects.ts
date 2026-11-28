import { mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import { z } from 'zod';
import type { Project } from '../shared/ipc.js';

const ProjectsSchema = z.object({
  projects: z.array(z.object({ path: z.string(), name: z.string(), addedAt: z.string() })),
});

function file(): string {
  return path.join(app.getPath('userData'), 'projects.json');
}

export async function listProjects(): Promise<Project[]> {
  try {
    const parsed = ProjectsSchema.safeParse(JSON.parse(await readFile(file(), 'utf8')));
    return parsed.success ? parsed.data.projects : [];
  } catch {
    return [];
  }
}

async function save(projects: Project[]): Promise<void> {
  await mkdir(path.dirname(file()), { recursive: true });
  const tmp = `${file()}.tmp`;
  await writeFile(tmp, JSON.stringify({ projects }, null, 2));
  await rename(tmp, file());
}

export async function addProject(dir: string): Promise<Project> {
  const real = await realpath(dir);
  const projects = await listProjects();
  const existing = projects.find((p) => p.path === real);
  if (existing) return existing;
  const project: Project = {
    path: real,
    name: path.basename(real),
    addedAt: new Date().toISOString(),
  };
  await save([project, ...projects]);
  return project;
}

export async function removeProject(dir: string): Promise<void> {
  await save((await listProjects()).filter((p) => p.path !== dir));
}
