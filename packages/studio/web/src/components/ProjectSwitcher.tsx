import { Check, ChevronsUpDown, FolderGit2, Globe, Loader2, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { deleteProjectApi, switchProjectApi } from '../api';
import type { ProjectKind, RegisteredProjectSummary } from '../types';
import { ModalDialog } from './ModalDialog';
import { Button } from './ui/button';
import { Checkbox } from './ui/checkbox';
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
  onRemoved?: (removedWasActive: boolean, message: string) => Promise<void> | void;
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
  onRemoved,
  onError,
  onAddProject,
}: ProjectSwitcherProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [pendingRemove, setPendingRemove] = useState<RegisteredProjectSummary | null>(null);
  const [deleteWorkspaceFiles, setDeleteWorkspaceFiles] = useState(false);
  const [removing, setRemoving] = useState(false);

  const websiteProjects = projects.filter((p) => p.kind === 'url');
  const repoProjects = projects.filter((p) => p.kind === 'repo');
  const canRemoveAny = projects.length > 1;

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

  const openRemoveDialog = (project: RegisteredProjectSummary) => {
    if (isRunning || !canRemoveAny) return;
    setMenuOpen(false);
    setDeleteWorkspaceFiles(false);
    setPendingRemove(project);
  };

  const handleConfirmRemove = async () => {
    if (!pendingRemove || removing) return;
    setRemoving(true);
    const target = pendingRemove;
    const wasActive = target.id === activeProjectId;
    try {
      const result = await deleteProjectApi(
        target.id,
        target.kind === 'url' ? deleteWorkspaceFiles : false,
      );
      setPendingRemove(null);
      setDeleteWorkspaceFiles(false);
      const message = result.deletedFiles
        ? `Removed ${target.name} and deleted its workspace files.`
        : `Removed ${target.name} from the switcher.`;
      if (onRemoved) {
        await onRemoved(wasActive, message);
      } else {
        await onSwitch(result.activeProjectId ?? '');
      }
    } catch (err: unknown) {
      onError?.(err instanceof Error ? err.message : 'Failed to remove project.');
    } finally {
      setRemoving(false);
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
            <div key={project.id} className="group flex items-center gap-1">
              <DropdownMenuItem
                disabled={isRunning || switchingId !== null || !project.exists}
                onSelect={() => void handleSelect(project.id)}
                className="min-w-0 flex-1"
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
              {canRemoveAny ? (
                <button
                  type="button"
                  disabled={isRunning || switchingId !== null}
                  onClick={() => openRemoveDialog(project)}
                  aria-label={`Remove ${project.name}`}
                  title={`Remove ${project.name}`}
                  className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition outline-none hover:bg-destructive-soft hover:text-destructive focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          );
        })}
      </DropdownMenuGroup>
    );
  };

  return (
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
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
        <DropdownMenuContent align="start" className="w-72">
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

      <ModalDialog
        open={pendingRemove !== null}
        title={pendingRemove ? `Remove "${pendingRemove.name}"?` : 'Remove project?'}
        description={
          pendingRemove?.kind === 'url'
            ? `Removes ${projectSubtitle(pendingRemove)} from the project switcher.`
            : 'Removes this repository from the project switcher. Your local git files are never modified.'
        }
        onClose={() => {
          if (!removing) {
            setPendingRemove(null);
            setDeleteWorkspaceFiles(false);
          }
        }}
      >
        <div className="space-y-4">
          {pendingRemove?.kind === 'url' ? (
            <label
              htmlFor="switcher-delete-workspace-files"
              className="flex cursor-pointer items-start gap-2.5 text-[0.75rem] text-foreground-2"
            >
              <Checkbox
                id="switcher-delete-workspace-files"
                checked={deleteWorkspaceFiles}
                disabled={removing}
                onCheckedChange={(checked) => setDeleteWorkspaceFiles(checked === true)}
                className="mt-0.5"
              />
              <span>
                Also delete the managed workspace files in <code>~/.healgate/workspaces</code>
              </span>
            </label>
          ) : (
            <p className="text-[0.75rem] text-foreground-2">
              Your git repository is never touched — only the switcher entry is removed.
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={removing}
              onClick={() => {
                setPendingRemove(null);
                setDeleteWorkspaceFiles(false);
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={removing}
              onClick={() => void handleConfirmRemove()}
            >
              {removing ? 'Removing...' : 'Remove project'}
            </Button>
          </div>
        </div>
      </ModalDialog>
    </>
  );
}
