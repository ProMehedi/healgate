import { Check, ChevronsUpDown, FolderGit2, Globe, Loader2, Plus } from 'lucide-react';
import { useState } from 'react';
import { switchProjectApi } from '../api';
import type { ProjectKind, RegisteredProjectSummary } from '../types';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';

interface ProjectSwitcherProps {
  activeProject: RegisteredProjectSummary | null;
  projects: RegisteredProjectSummary[];
  activeProjectId: string | null;
  isRunning: boolean;
  disabled?: boolean;
  onSwitch: (id: string) => Promise<void> | void;
  onError?: (message: string) => void;
  onAddProject: () => void;
}

function projectSubtitle(project: RegisteredProjectSummary): string {
  if (project.kind === 'url') {
    try {
      return new URL(project.baseURL).hostname;
    } catch {
      return project.baseURL;
    }
  }
  const parts = project.projectDir.split(/[\\/]/).filter(Boolean);
  return parts.slice(-2).join('/');
}

function ProjectIcon({ kind, className }: { kind: ProjectKind; className?: string }) {
  if (kind === 'url') {
    return <Globe aria-hidden="true" className={className} />;
  }
  return <FolderGit2 aria-hidden="true" className={className} />;
}

export function ProjectSwitcher({
  activeProject,
  projects,
  activeProjectId,
  isRunning,
  disabled,
  onSwitch,
  onError,
  onAddProject,
}: ProjectSwitcherProps) {
  const [switchingId, setSwitchingId] = useState<string | null>(null);

  const websiteProjects = projects.filter((p) => p.kind === 'url');
  const repoProjects = projects.filter((p) => p.kind === 'repo');

  const handleSelect = async (id: string) => {
    if (isRunning || id === activeProjectId || switchingId) return;
    setSwitchingId(id);
    try {
      await switchProjectApi(id);
      await onSwitch(id);
    } catch (err: unknown) {
      onError?.(err instanceof Error ? err.message : 'Failed to switch project.');
    } finally {
      setSwitchingId(null);
    }
  };

  const renderGroup = (label: string, items: RegisteredProjectSummary[]) => {
    if (items.length === 0) return null;
    return (
      <DropdownMenuGroup>
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        {items.map((project) => {
          const active = project.id === activeProjectId;
          const switching = switchingId === project.id;
          return (
            <DropdownMenuItem
              key={project.id}
              disabled={isRunning || switchingId !== null || !project.exists}
              onSelect={() => void handleSelect(project.id)}
            >
              <ProjectIcon kind={project.kind} className="shrink-0 opacity-70" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium">{project.name}</span>
                <span className="truncate font-mono text-[0.625rem] text-muted-foreground">
                  {projectSubtitle(project)}
                </span>
              </span>
              {!project.exists ? (
                <span className="shrink-0 font-mono text-[0.625rem] text-muted-foreground">
                  Missing
                </span>
              ) : switching ? (
                <Loader2 aria-hidden="true" className="shrink-0 animate-spin" />
              ) : active ? (
                <Check aria-hidden="true" className="shrink-0 text-accent-foreground" />
              ) : null}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuGroup>
    );
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        className="flex w-full cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition outline-none hover:border-border-strong focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-55"
        style={{
          background: 'var(--hg-rail-card-bg)',
          borderColor: 'var(--hg-rail-border)',
          color: 'var(--hg-rail-heading)',
        }}
        aria-label="Switch project"
      >
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent text-accent-foreground">
          {switchingId ? (
            <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
          ) : activeProject ? (
            <ProjectIcon kind={activeProject.kind} className="h-3.5 w-3.5" />
          ) : (
            <Plus aria-hidden="true" className="h-3.5 w-3.5" />
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[0.8125rem] font-semibold">
            {activeProject?.name ?? 'Add project'}
          </span>
          <span
            className="truncate font-mono text-[0.625rem]"
            style={{ color: 'var(--hg-rail-muted)' }}
          >
            {activeProject ? projectSubtitle(activeProject) : 'website or repository'}
          </span>
        </span>
        <ChevronsUpDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {projects.length === 0 ? (
          <div className="px-2 py-1.5 text-[0.75rem] text-muted-foreground">
            No projects yet — add a website or repo below.
          </div>
        ) : (
          <>
            {renderGroup('Websites', websiteProjects)}
            {websiteProjects.length > 0 && repoProjects.length > 0 ? (
              <DropdownMenuSeparator />
            ) : null}
            {renderGroup('Local repositories', repoProjects)}
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={isRunning} onSelect={onAddProject}>
          <Plus aria-hidden="true" />
          Add website or repo
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
