import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  CaretRightIcon,
  CheckIcon,
  XIcon,
  FolderIcon,
  FolderPlusIcon,
} from '@phosphor-icons/react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { Input } from '@/components/ui/input';
import { createFolder, errorMessage } from '@lib/media-client';

function FolderCaret() {
  return (
    <CaretRightIcon className="transition-transform group-data-panel-open/button:rotate-90" />
  );
}

function FolderMenu({
  children,
  onNew,
  disabled,
}: {
  children: ReactNode;
  onNew: () => void;
  disabled: boolean;
}) {
  if (disabled) return children;
  return (
    <ContextMenu>
      <ContextMenuTrigger>{children}</ContextMenuTrigger>
      <ContextMenuContent finalFocus={false}>
        <ContextMenuItem onClick={onNew}>
          <FolderPlusIcon />
          New folder
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

function ProjectFolder({
  children,
  revealed,
  header,
  indent = true,
}: {
  children: ReactNode;
  revealed: boolean;
  header: ReactNode;
  indent?: boolean;
}) {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    if (revealed) setOpen(true);
  }, [revealed]);

  return (
    <Collapsible open={open || revealed} onOpenChange={setOpen}>
      {header}
      {children && (
        <CollapsibleContent
          className={cn('grid grid-cols-1', indent && 'ml-3')}
        >
          {children}
        </CollapsibleContent>
      )}
    </Collapsible>
  );
}

function RootTrigger({
  name,
  ready,
  action = false,
}: {
  name: string;
  ready: boolean;
  action?: boolean;
}) {
  return (
    <CollapsibleTrigger
      render={
        <Button
          variant="ghost"
          size="sm"
          className={cn(
            'aria-expanded:hover:bg-muted w-full justify-start gap-0 px-0 aria-expanded:bg-transparent',
            action && 'pr-7',
          )}
        />
      }
      disabled={!ready}
    >
      <span className="grid w-7 shrink-0 place-items-center">
        <FolderCaret />
      </span>
      <span className="flex items-center gap-1">
        <FolderIcon />
        {name}
      </span>
    </CollapsibleTrigger>
  );
}

export function MediaProjects({
  projects,
  selected,
  ready,
  onSelect,
  onCreated,
}: {
  projects: string[];
  selected: string;
  ready: boolean;
  onSelect: (project: string) => void;
  onCreated: (project: string) => void;
}) {
  const [draft, setDraft] = useState<{ parent: string; name: string } | null>(
    null,
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const editor = useRef<HTMLFormElement>(null);
  const newFolderButton = useRef<HTMLButtonElement>(null);
  const branches = new Map<string, string[]>();
  for (const path of projects) {
    const separator = path.lastIndexOf('/');
    const parent = separator < 0 ? '' : path.slice(0, separator);
    const entries = branches.get(parent) ?? [];
    entries.push(path);
    branches.set(parent, entries);
  }

  const editing = draft !== null;
  useEffect(() => {
    if (!editing || pending) return;
    function dismiss(event: MouseEvent) {
      if (!(event.target instanceof Node)) return;
      if (
        editor.current?.contains(event.target) ||
        newFolderButton.current?.contains(event.target)
      )
        return;
      setDraft(null);
    }
    document.addEventListener('click', dismiss, true);
    return () => document.removeEventListener('click', dismiss, true);
  }, [editing, pending]);

  function beginFolder(parent: string) {
    setError('');
    setDraft({ parent, name: '' });
  }

  function finishFolder() {
    setDraft(null);
    requestAnimationFrame(() => newFolderButton.current?.focus());
  }

  async function addFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || pending) return;
    const name = draft.name.trim();
    if (!name) return finishFolder();
    const path = draft.parent ? `${draft.parent}/${name}` : name;
    if (projects.includes(path)) {
      setError('A folder with this name already exists.');
      return;
    }
    setPending(true);
    setError('');
    try {
      onCreated(await createFolder(name, draft.parent));
      finishFolder();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  const draftForm = draft && (
    <form
      ref={editor}
      className="grid min-w-0 gap-1"
      noValidate
      onSubmit={addFolder}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !pending) {
          event.preventDefault();
          finishFolder();
        }
      }}
    >
      <div className="bg-muted/60 focus-within:ring-ring/50 flex h-7 min-w-0 items-center gap-1 rounded-md pr-0.5 pl-7 focus-within:ring-1">
        <FolderIcon className="size-3.5 shrink-0" aria-hidden="true" />
        {/* Keep a 16px mobile input to avoid Safari focus zoom. Scale it to match the 0.8rem folder labels. */}
        <div className="h-full min-w-0 flex-1 overflow-hidden">
          <Input
            className="h-full rounded-none border-0 bg-transparent p-0 font-medium shadow-none focus-visible:ring-0 max-md:w-[125%] max-md:origin-left max-md:scale-80 md:text-[0.8rem] dark:bg-transparent"
            key={draft.parent}
            aria-label="Folder name"
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'new-folder-error' : undefined}
            placeholder="New folder"
            enterKeyHint="done"
            value={draft.name}
            onChange={(event) => {
              setDraft({ ...draft, name: event.target.value });
              setError('');
            }}
            maxLength={80}
            readOnly={pending}
            autoFocus
          />
        </div>
        <Button
          type="submit"
          variant="ghost"
          size="icon-xs"
          disabled={pending}
          aria-label={draft.name.trim() ? 'Create folder' : 'Cancel'}
        >
          {draft.name.trim() ? <CheckIcon /> : <XIcon />}
        </Button>
      </div>
      {error && (
        <p
          id="new-folder-error"
          role="alert"
          className="text-destructive text-xs"
        >
          {error}
        </p>
      )}
    </form>
  );

  function renderFolders(parent: string, depth = 0): ReactNode {
    return branches.get(parent)?.map((path) => {
      const name = path.slice(path.lastIndexOf('/') + 1);
      const addingChild = draft?.parent === path;
      const hasPanel = branches.has(path) || addingChild;
      return (
        <ProjectFolder
          key={path}
          indent={depth < 3}
          revealed={
            addingChild || Boolean(draft?.parent.startsWith(path + '/'))
          }
          header={
            <FolderMenu
              onNew={() => beginFolder(path)}
              disabled={!ready || pending}
            >
              <div className="relative">
                {hasPanel && (
                  <CollapsibleTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="aria-expanded:hover:bg-muted absolute top-0 left-0 z-10 aria-expanded:bg-transparent [&_svg:not([class*=size-])]:size-3.5"
                      />
                    }
                    aria-label={'Toggle ' + name}
                    disabled={!ready}
                  >
                    <FolderCaret />
                  </CollapsibleTrigger>
                )}
                <Button
                  variant={selected === path ? 'secondary' : 'ghost'}
                  size="sm"
                  aria-current={selected === path ? 'true' : undefined}
                  className="w-full justify-start pl-7"
                  disabled={!ready}
                  onClick={() => onSelect(path)}
                >
                  <FolderIcon />
                  <span className="truncate" title={name}>
                    {name}
                  </span>
                </Button>
              </div>
            </FolderMenu>
          }
        >
          {hasPanel && (
            <>
              {addingChild && draftForm}
              {renderFolders(path, depth + 1)}
            </>
          )}
        </ProjectFolder>
      );
    });
  }

  return (
    <nav aria-label="Projects">
      <ProjectFolder
        revealed={editing}
        header={
          <div className="relative">
            <RootTrigger name="projects" ready={ready} action />
            <Button
              ref={newFolderButton}
              variant="ghost"
              size="icon-sm"
              className="absolute top-0 right-0"
              aria-label="New folder"
              title="New folder in v1"
              disabled={!ready || pending}
              onClick={() =>
                draft?.parent === '' ? finishFolder() : beginFolder('')
              }
            >
              <FolderPlusIcon />
            </Button>
          </div>
        }
      >
        <ProjectFolder
          revealed={editing}
          header={
            <FolderMenu
              disabled={!ready || pending}
              onNew={() => beginFolder('')}
            >
              <RootTrigger name="v1" ready={ready} />
            </FolderMenu>
          }
        >
          {draft?.parent === '' && draftForm}
          {renderFolders('')}
        </ProjectFolder>
      </ProjectFolder>
    </nav>
  );
}
