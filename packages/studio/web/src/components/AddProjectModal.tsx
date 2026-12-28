import { AlertCircle, FolderGit2, Globe, Loader2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { addRepoProjectApi, addUrlProjectApi } from '../api';
import { ModalDialog } from './ModalDialog';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';

interface AddProjectModalProps {
  open: boolean;
  onClose: () => void;
  onAdded: (message: string) => void;
}

type AddProjectTab = 'website' | 'repo';

export function AddProjectModal({ open, onClose, onAdded }: AddProjectModalProps) {
  const [activeTab, setActiveTab] = useState<AddProjectTab>('website');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [websiteName, setWebsiteName] = useState('');
  const [repoPath, setRepoPath] = useState('');
  const [repoName, setRepoName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setWebsiteUrl('');
    setWebsiteName('');
    setRepoPath('');
    setRepoName('');
    setError(null);
  };

  const handleClose = () => {
    if (!submitting) {
      reset();
      onClose();
    }
  };

  const handleAddWebsite = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    if (!websiteUrl.trim()) {
      setError('Enter a website URL like https://staging.example.com');
      return;
    }
    setSubmitting(true);
    try {
      const result = await addUrlProjectApi({
        url: websiteUrl.trim(),
        ...(websiteName.trim() ? { name: websiteName.trim() } : {}),
      });
      onAdded(
        result.runtimeInstalled === false
          ? `Added ${result.project.name} (Playwright runtime install skipped).`
          : `Added ${result.project.name} — managed workspace ready at $0 per run.`,
      );
      reset();
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to add website.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddRepo = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    if (!repoPath.trim()) {
      setError('Enter an absolute repository path like /Users/me/projects/my-app');
      return;
    }
    setSubmitting(true);
    try {
      const result = await addRepoProjectApi({
        path: repoPath.trim(),
        ...(repoName.trim() ? { name: repoName.trim() } : {}),
      });
      onAdded(`Added ${result.project.name} from your local repository.`);
      reset();
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to add repository.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalDialog
      open={open}
      title="Add project"
      description="Switch between live websites and local repositories without restarting Studio."
      onClose={handleClose}
    >
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          setActiveTab(value as AddProjectTab);
          setError(null);
        }}
      >
        <TabsList className="w-full">
          <TabsTrigger value="website" className="flex-1">
            <Globe aria-hidden="true" />
            Website URL
          </TabsTrigger>
          <TabsTrigger value="repo" className="flex-1">
            <FolderGit2 aria-hidden="true" />
            Local repository
          </TabsTrigger>
        </TabsList>

        <TabsContent value="website" className="mt-4">
          <form onSubmit={(e) => void handleAddWebsite(e)} className="space-y-3.5">
            <div>
              <label
                htmlFor="add-website-url"
                className="block text-[0.75rem] font-medium text-foreground-2"
              >
                Website URL
              </label>
              <Input
                id="add-website-url"
                type="url"
                disabled={submitting}
                value={websiteUrl}
                onChange={(e) => {
                  setWebsiteUrl(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="https://staging.example.com"
                className="mt-1.5 font-mono"
              />
            </div>
            <div>
              <label
                htmlFor="add-website-name"
                className="block text-[0.75rem] font-medium text-foreground-2"
              >
                Display name <span className="text-muted-foreground">(optional)</span>
              </label>
              <Input
                id="add-website-name"
                type="text"
                disabled={submitting}
                value={websiteName}
                onChange={(e) => setWebsiteName(e.target.value)}
                placeholder="Staging Storefront"
                className="mt-1.5"
              />
            </div>
            <p className="text-[0.72rem] leading-relaxed text-foreground-2">
              Creates a managed workspace in <code>~/.healgate/workspaces</code> and shares one
              local Playwright install. Runs cost $0.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <Button type="button" variant="outline" disabled={submitting} onClick={handleClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? (
                  <>
                    <Loader2 aria-hidden="true" className="animate-spin" />
                    Adding website...
                  </>
                ) : (
                  'Add website'
                )}
              </Button>
            </div>
          </form>
        </TabsContent>

        <TabsContent value="repo" className="mt-4">
          <form onSubmit={(e) => void handleAddRepo(e)} className="space-y-3.5">
            <div>
              <label
                htmlFor="add-repo-path"
                className="block text-[0.75rem] font-medium text-foreground-2"
              >
                Repository path
              </label>
              <Input
                id="add-repo-path"
                type="text"
                disabled={submitting}
                value={repoPath}
                onChange={(e) => {
                  setRepoPath(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="/Users/me/projects/my-app"
                className="mt-1.5 font-mono"
              />
            </div>
            <div>
              <label
                htmlFor="add-repo-name"
                className="block text-[0.75rem] font-medium text-foreground-2"
              >
                Display name <span className="text-muted-foreground">(optional)</span>
              </label>
              <Input
                id="add-repo-name"
                type="text"
                disabled={submitting}
                value={repoName}
                onChange={(e) => setRepoName(e.target.value)}
                placeholder="My App"
                className="mt-1.5"
              />
            </div>
            <p className="text-[0.72rem] leading-relaxed text-foreground-2">
              Keeps <code>tests/*.spec.ts</code> inside your repo and unlocks git-diff{' '}
              <code>UI_DRIFT</code> healing.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <Button type="button" variant="outline" disabled={submitting} onClick={handleClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? (
                  <>
                    <Loader2 aria-hidden="true" className="animate-spin" />
                    Adding repository...
                  </>
                ) : (
                  'Add repository'
                )}
              </Button>
            </div>
          </form>
        </TabsContent>
      </Tabs>

      {error ? (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive-soft px-3 py-2 text-[0.75rem] text-destructive"
        >
          <AlertCircle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="break-words">{error}</span>
        </div>
      ) : null}
    </ModalDialog>
  );
}
