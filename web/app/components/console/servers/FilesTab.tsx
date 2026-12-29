"use client";

import { ChangeEvent, DragEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Download, File, FilePlus, FileText, Folder, FolderPlus, Pencil, RefreshCw, Search, Trash2, Upload } from "lucide-react";
import { useConsole } from "../../../console/ConsoleProvider";
import { formatBytes, relativeTime } from "../../../console/lib/format";
import type { FileEntry } from "../../../console/lib/types";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  focusRing,
  IconButton,
  Input,
  ListSurface,
  Modal,
  Mono,
  MoreMenu,
  Skeleton,
  Textarea,
} from "../ui";
import { useServerFiles } from "./api";
import { useWebI18n } from "@/app/lib/i18n";

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");
const join = (dir: string, name: string) => (dir === "." ? name : `${dir}/${name}`);
const errText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);
const BINARY_EXT_RE =
  /\.(jar|zip|tar|gz|tgz|7z|rar|png|jpe?g|gif|webp|ico|pdf|so|dll|exe|bin|dat|db|sqlite|tmod|pak|pck|wld|twld|bak)$/i;
const MAX_EDIT_BYTES = 2 * 1024 * 1024;

interface Editing {
  path: string;
  content: string;
  original: string;
}

export function FilesTab({ name }: { name: string }) {
  const { t, tf } = useWebI18n();
  const { toast } = useConsole();
  const files = useServerFiles(name);
  const { list } = files;
  const uploadInputRef = useRef<HTMLInputElement>(null);

  const [dir, setDir] = useState(".");
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [editing, setEditing] = useState<Editing | null>(null);
  const [opening, setOpening] = useState("");
  const [saving, setSaving] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);

  const [folderOpen, setFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [creating, setCreating] = useState(false);

  const [newFileOpen, setNewFileOpen] = useState(false);
  const [newFileName, setNewFileName] = useState("");
  const [creatingFile, setCreatingFile] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ name: string; pct: number } | null>(null);
  const [downloadingPath, setDownloadingPath] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const dragDepthRef = useRef(0);

  const [toRename, setToRename] = useState<{ path: string; name: string; isDir?: boolean } | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renaming, setRenaming] = useState(false);

  const [toDelete, setToDelete] = useState<{ path: string; name: string; isDir?: boolean } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(
    async (target: string) => {
      setLoading(true);
      setLoadError("");
      try {
        const items = await list(target);
        items.sort((a, b) => Number(!!b.isDir) - Number(!!a.isDir) || a.name.localeCompare(b.name));
        setEntries(items);
        setDir(target);
        setSearchQuery("");
      } catch (err) {
        setLoadError(tf("{v0}。若服务器刚创建，请等待启动完成后重试。", { v0: errText(err, t("读取目录失败")) }));
      } finally {
        setLoading(false);
      }
    },
    [list, tf, t],
  );

  useEffect(() => {
    void load(".");
  }, [load]);

  const segments = dir === "." ? [] : dir.split("/").filter((s) => s && s !== ".");
  const pathOf = (e: FileEntry) => e.path || join(dir, e.name);
  const dirty = !!editing && editing.content !== editing.original;
  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => e.name.toLowerCase().includes(q));
  }, [entries, searchQuery]);

  async function openFile(path: string, size?: number) {
    if (BINARY_EXT_RE.test(path) || (typeof size === "number" && size > MAX_EDIT_BYTES)) {
      toast("error", t("该文件为二进制或超过 2 MB，请下载到本地查看"));
      return;
    }
    setOpening(path);
    try {
      const text = await files.read(path);
      setEditing({ path, content: text, original: text });
    } catch (err) {
      toast("error", tf("{v0}，请稍后重试", { v0: errText(err, t("读取文件失败")) }));
    } finally {
      setOpening("");
    }
  }

  async function save() {
    if (!editing) return;
    setSaving(true);
    try {
      await files.write(editing.path, editing.content);
      setEditing({ ...editing, original: editing.content });
      toast("success", tf("已保存 {path}", { path: editing.path }));
      await load(dir);
    } catch (err) {
      toast("error", tf("{v0}，请稍后重试", { v0: errText(err, t("保存失败")) }));
    } finally {
      setSaving(false);
    }
  }

  async function createFolder(e: FormEvent) {
    e.preventDefault();
    const n = folderName.trim();
    if (!n) return;
    setCreating(true);
    try {
      await files.mkdir(join(dir, n));
      toast("success", tf("已新建文件夹 {n}", { n }));
      setFolderName("");
      setFolderOpen(false);
      await load(dir);
    } catch (err) {
      toast("error", tf("{v0}，请检查名称后重试", { v0: errText(err, t("新建文件夹失败")) }));
    } finally {
      setCreating(false);
    }
  }

  async function createFile(e: FormEvent) {
    e.preventDefault();
    const n = newFileName.trim();
    if (!n) return;
    const targetPath = join(dir, n);
    setCreatingFile(true);
    try {
      await files.write(targetPath, "");
      toast("success", tf("已新建文件 {n}", { n }));
      setNewFileName("");
      setNewFileOpen(false);
      await load(dir);
      setEditing({ path: targetPath, content: "", original: "" });
    } catch (err) {
      toast("error", tf("{v0}，请检查名称后重试", { v0: errText(err, t("新建文件失败")) }));
    } finally {
      setCreatingFile(false);
    }
  }

  async function uploadFiles(selected: File[]) {
    if (!selected.length) return;
    setUploading(true);
    try {
      for (const file of selected) {
        setUploadProgress({ name: file.name, pct: 0 });
        await files.upload(join(dir, file.name), file, (pct) => {
          setUploadProgress({ name: file.name, pct });
        });
      }
      toast("success", selected.length === 1 ? tf("已上传 {name}", { name: selected[0].name }) : tf("已上传 {length} 个文件", { length: selected.length }));
      await load(dir);
    } catch (err) {
      toast("error", tf("{v0}，请稍后重试", { v0: errText(err, t("上传文件失败")) }));
    } finally {
      setUploadProgress(null);
      setUploading(false);
    }
  }

  async function handleUploadChange(e: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(e.target.files || []);
    e.target.value = "";
    await uploadFiles(selected);
  }

  function handleDragEnter(e: DragEvent<HTMLDivElement>) {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setIsDragging(true);
  }

  function handleDragOver(e: DragEvent<HTMLDivElement>) {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
    if (!isDragging) setIsDragging(true);
  }

  function handleDragLeave(e: DragEvent<HTMLDivElement>) {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  }

  async function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragging(false);
    const dropped = Array.from(e.dataTransfer?.files || []);
    if (dropped.length > 0) {
      await uploadFiles(dropped);
    }
  }

  function openRenameModal(entry: { path: string; name: string; isDir?: boolean }) {
    setToRename(entry);
    setRenameValue(entry.name);
  }

  async function submitRename(e: FormEvent) {
    e.preventDefault();
    if (!toRename) return;
    const trimmed = renameValue.trim();
    if (!trimmed || trimmed === toRename.name) {
      setToRename(null);
      return;
    }
    if (trimmed.includes("/") || trimmed.includes("\\")) {
      toast("error", t("名称不能包含路径分隔符"));
      return;
    }
    const parentDir = toRename.path.includes("/")
      ? toRename.path.slice(0, toRename.path.lastIndexOf("/")) || "/"
      : dir;
    const newPath = parentDir === "." ? trimmed : `${parentDir.replace(/\/$/, "")}/${trimmed}`;
    setRenaming(true);
    try {
      await files.rename(toRename.path, newPath);
      if (editing?.path === toRename.path) {
        setEditing({ ...editing, path: newPath });
      }
      toast("success", tf("已重命名为 {trimmed}", { trimmed }));
      setToRename(null);
      await load(dir);
    } catch (err) {
      toast("error", tf("{v0}，请稍后重试", { v0: errText(err, t("重命名失败")) }));
    } finally {
      setRenaming(false);
    }
  }

  async function handleDownload(path: string, filename: string) {
    setDownloadingPath(path);
    try {
      await files.download(path, filename);
    } catch (err) {
      toast("error", tf("{v0}，请稍后重试", { v0: errText(err, t("下载文件失败")) }));
    } finally {
      setDownloadingPath("");
    }
  }

  async function confirmDelete() {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await files.rm(toDelete.path);
      if (editing?.path === toDelete.path) setEditing(null);
      toast("success", tf("已删除 {name}", { name: toDelete.name }));
      setToDelete(null);
      await load(dir);
    } catch (err) {
      toast("error", tf("{v0}，请稍后重试", { v0: errText(err, t("删除失败")) }));
    } finally {
      setDeleting(false);
    }
  }

  const closeEditor = () => (dirty ? setDiscardOpen(true) : setEditing(null));

  return (
    <div>
      <Card className="min-w-0 overflow-hidden">
        <div
          className="relative"
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={(e) => void handleDrop(e)}
        >
        {isDragging && (
          <div className="pointer-events-none absolute inset-2 z-20 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#2B3AE8] bg-[#EEF1FF]/90 px-6 py-8 text-center backdrop-blur-[2px]">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#2B3AE8] text-white shadow-sm">
              <Upload className="h-5 w-5" />
            </div>
            <p className="mt-3 text-sm font-semibold text-[#14161F]">
              {t("松开鼠标上传至")} <Mono>{dir === "." ? t("根目录") : dir}</Mono>
            </p>
            <p className="mt-1 text-xs text-[#5B6075]">{t("支持拖拽单个或多个文件快速上传")}</p>
          </div>
        )}
        <div className="space-y-3 border-b border-[#EEF0F7] px-4 py-3.5 sm:flex sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:space-y-0 sm:px-6 sm:py-4">
          <div className="flex items-center justify-between gap-2 sm:min-w-0 sm:flex-1">
            <nav
              aria-label={t("当前路径")}
              className="flex min-w-0 flex-1 flex-nowrap items-center gap-1 overflow-x-auto whitespace-nowrap text-base [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-wrap sm:overflow-visible"
            >
              <button
                type="button"
                onClick={() => void load(".")}
                className={cx(
                  "shrink-0 rounded-md font-semibold",
                  segments.length
                    ? "-ml-1.5 px-1.5 py-0.5 text-[#2B3AE8] hover:bg-[#EEF1FF]"
                    : "text-[#14161F]",
                  focusRing,
                )}
              >
                {t("根目录")}
              </button>
              {segments.map((seg, i) => {
                const target = segments.slice(0, i + 1).join("/");
                const last = i === segments.length - 1;
                return (
                  <span key={target} className="inline-flex shrink-0 items-center gap-1">
                    <ChevronRight className="h-4 w-4 text-[#8A90A6]" aria-hidden />
                    <button
                      type="button"
                      disabled={last}
                      onClick={() => void load(target)}
                      className={cx(
                        "rounded-md px-1.5 py-0.5 font-mono text-sm font-medium",
                        last ? "text-[#14161F]" : "text-[#2B3AE8] hover:bg-[#EEF1FF]",
                        focusRing,
                      )}
                    >
                      {seg}
                    </button>
                  </span>
                );
              })}
            </nav>

            {/* Mobile Row-1 Compact Actions: Upload + MoreMenu (New File / New Folder / Refresh) */}
            <div className="flex shrink-0 items-center gap-1.5 sm:hidden">
              <Button
                size="sm"
                variant="primary"
                icon={<Upload className="h-3.5 w-3.5" />}
                loading={uploading}
                onClick={() => uploadInputRef.current?.click()}
              >
                {t("上传")}
              </Button>
              <MoreMenu
                label={t("更多文件操作")}
                className="h-8 w-8"
                items={[
                  {
                    label: t("新建文件"),
                    icon: <FilePlus className="h-4 w-4" />,
                    onSelect: () => setNewFileOpen(true),
                  },
                  {
                    label: t("新建文件夹"),
                    icon: <FolderPlus className="h-4 w-4" />,
                    onSelect: () => setFolderOpen(true),
                  },
                  {
                    label: t("刷新目录"),
                    icon: <RefreshCw className={cx("h-4 w-4", loading && "animate-spin")} />,
                    disabled: loading,
                    onSelect: () => void load(dir),
                  },
                ]}
              />
            </div>
          </div>

          <input
            ref={uploadInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => void handleUploadChange(e)}
          />

          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            {entries.length > 0 && (
              <div className="relative w-full sm:w-48">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8A90A6]" />
                <Input
                  placeholder={t("过滤文件或目录...")}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-8 bg-[#F7F8FC] pl-8 text-[13px] focus:bg-white sm:h-9 sm:bg-white"
                />
              </div>
            )}
            <div className="hidden items-center gap-2 sm:flex">
              <Button
                size="sm"
                icon={<Upload className="h-3.5 w-3.5" />}
                loading={uploading}
                onClick={() => uploadInputRef.current?.click()}
              >
                {t("上传文件")}
              </Button>
              <Button size="sm" icon={<FilePlus className="h-3.5 w-3.5" />} onClick={() => setNewFileOpen(true)}>
                {t("新建文件")}
              </Button>
              <Button size="sm" icon={<FolderPlus className="h-3.5 w-3.5" />} onClick={() => setFolderOpen(true)}>
                {t("新建文件夹")}
              </Button>
              <IconButton label={t("刷新")} onClick={() => void load(dir)} disabled={loading}>
                <RefreshCw className={cx("h-4 w-4", loading && "animate-spin")} />
              </IconButton>
            </div>
          </div>
        </div>

        {uploadProgress && (
          <div className="border-b border-[#EEF0F7] bg-[#F7F8FC] px-6 py-2.5">
            <div className="flex items-center justify-between gap-2 text-xs text-[#5B6075]">
              <span className="truncate">{t("正在上传：")}{uploadProgress.name}</span>
              <span className="shrink-0 tabular-nums">{uploadProgress.pct}%</span>
            </div>
            <progress className="gp-progress mt-1.5 h-1.5 w-full" value={uploadProgress.pct} max={100} />
          </div>
        )}

        <ListSurface>
          {loading && entries.length === 0 ? (
            <div className="space-y-2.5 px-6 py-5">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : loadError ? (
            <EmptyState
              image={null}
              title={t("无法读取目录")}
              body={loadError}
              action={<Button onClick={() => void load(dir)}>{t("重试")}</Button>}
            />
          ) : entries.length === 0 ? (
            <EmptyState image={null} title={t("当前目录为空")} body={t("支持将本地文件直接拖拽到此区域上传，或点击上方按钮新建文件与文件夹。")} />
          ) : filteredEntries.length === 0 ? (
            <EmptyState image={null} title={t("没有匹配的文件或文件夹")} />
          ) : (
            <div>
            <div className="hidden border-b border-[#EEF0F7] bg-[#FAFBFD] px-6 py-2.5 text-[12px] font-medium text-[#8A90A6] sm:flex sm:items-center sm:gap-3">
              <span className="min-w-0 flex-1">{t("名称")}</span>
              <span className="w-24 shrink-0 text-right">{t("大小")}</span>
              <span className="hidden w-28 shrink-0 text-right md:block">{t("修改时间")}</span>
              <span className="w-[104px] shrink-0 text-right">{t("操作")}</span>
            </div>
            <ul className="divide-y divide-[#EEF0F7]">
              {filteredEntries.map((e) => {
                const p = pathOf(e);
                const active = editing?.path === p;
                return (
                  <li
                    key={p}
                    className={cx(
                      "group flex items-center gap-2 px-4 py-3 transition-colors hover:bg-[#FAFBFD] sm:gap-3 sm:px-6 sm:py-3.5",
                      active && "bg-[#F5F7FF]",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => void (e.isDir ? load(p) : openFile(p, e.size))}
                      disabled={opening === p}
                      className={cx(
                        "flex min-w-0 flex-1 items-center gap-3 rounded-lg py-0.5 text-left",
                        focusRing,
                      )}
                    >
                      {e.isDir ? (
                        <Folder className="h-4 w-4 shrink-0 text-[#2B3AE8]" aria-hidden />
                      ) : /\.(txt|log|json|ya?ml|properties|cfg|conf|ini|toml|md|sh)$/i.test(e.name) ? (
                        <FileText className="h-4 w-4 shrink-0 text-[#5B6075]" aria-hidden />
                      ) : (
                        <File className="h-4 w-4 shrink-0 text-[#8A90A6]" aria-hidden />
                      )}
                      <div className="min-w-0 flex-1">
                        <Mono className="block truncate text-[#14161F]">{e.name}</Mono>
                        <div className="mt-0.5 text-[11px] tabular-nums text-[#8A90A6] sm:hidden">
                          {e.isDir ? t("文件夹") : formatBytes(e.size)} · {relativeTime(e.modTime)}
                        </div>
                      </div>
                      <span className="hidden w-24 shrink-0 text-right text-[13px] tabular-nums text-[#8A90A6] sm:block">
                        {e.isDir ? "—" : formatBytes(e.size)}
                      </span>
                      <span className="hidden w-28 shrink-0 text-right text-[13px] text-[#8A90A6] md:block">
                        {relativeTime(e.modTime)}
                      </span>
                    </button>
                    <div className="shrink-0 sm:hidden">
                      <MoreMenu
                        label={tf("更多操作 ({name})", { name: e.name })}
                        className="h-8 w-8 bg-transparent"
                        items={[
                          {
                            label: t("重命名"),
                            icon: <Pencil className="h-4 w-4" />,
                            onSelect: () => openRenameModal({ path: p, name: e.name, isDir: e.isDir }),
                          },
                          ...(!e.isDir
                            ? [
                                {
                                  label: t("下载文件"),
                                  icon: <Download className="h-4 w-4" />,
                                  disabled: downloadingPath === p,
                                  onSelect: () => void handleDownload(p, e.name),
                                },
                              ]
                            : []),
                          {
                            label: t("删除"),
                            icon: <Trash2 className="h-4 w-4" />,
                            danger: true,
                            onSelect: () => setToDelete({ path: p, name: e.name, isDir: e.isDir }),
                          },
                        ]}
                      />
                    </div>
                    <div className="hidden w-[116px] shrink-0 items-center justify-end gap-1 sm:flex">
                      <IconButton
                        label={tf("重命名 {name}", { name: e.name })}
                        onClick={() => openRenameModal({ path: p, name: e.name, isDir: e.isDir })}
                        className="bg-transparent opacity-100 hover:bg-[#EEF1FF] hover:text-[#2B3AE8] sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
                      >
                        <Pencil className="h-4 w-4" />
                      </IconButton>
                      {!e.isDir && (
                        <IconButton
                          label={tf("下载 {name}", { name: e.name })}
                          disabled={downloadingPath === p}
                          onClick={() => void handleDownload(p, e.name)}
                          className="bg-transparent opacity-100 hover:bg-[#EEF1FF] hover:text-[#2B3AE8] sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
                        >
                          <Download className="h-4 w-4" />
                        </IconButton>
                      )}
                      <IconButton
                        label={tf("删除 {name}", { name: e.name })}
                        onClick={() => setToDelete({ path: p, name: e.name, isDir: e.isDir })}
                        className="bg-transparent opacity-100 hover:bg-[#FEF3F2] hover:text-[#D92D20] sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
                      >
                        <Trash2 className="h-4 w-4" />
                      </IconButton>
                    </div>
                  </li>
                );
              })}
              </ul>
            </div>
          )}
        </ListSurface>
        </div>
      </Card>

      <Modal
        open={!!editing}
        onClose={closeEditor}
        width="max-w-3xl"
        title={
          <span className="inline-flex items-center gap-2">
            <Mono className="text-sm text-[#14161F]">{editing?.path || t("编辑文件")}</Mono>
            {dirty && <Badge tone="warning">{t("未保存")}</Badge>}
          </span>
        }
        footer={
          <>
            <Button variant="ghost" disabled={saving} onClick={closeEditor}>
              {t("取消")}
            </Button>
            <Button
              variant="primary"
              loading={saving}
              disabled={!dirty}
              onClick={() => void save()}
            >
              {t("保存")}
            </Button>
          </>
        }
      >
        {editing && (
          <Textarea
            aria-label={tf("编辑 {path}", { path: editing.path })}
            value={editing.content}
            spellCheck={false}
            onChange={(ev) => setEditing({ ...editing, content: ev.target.value })}
            onKeyDown={(ev) => {
              if ((ev.metaKey || ev.ctrlKey) && ev.key === "s") {
                ev.preventDefault();
                if (dirty && !saving) void save();
              }
            }}
            className="h-[440px] resize-y font-mono text-[12.5px] leading-relaxed"
          />
        )}
      </Modal>

      <Modal
        open={newFileOpen}
        onClose={() => setNewFileOpen(false)}
        title={t("新建文件")}
        description={
          <>
            {t("将创建在")} <Mono>{dir === "." ? t("根目录") : dir}</Mono> {t("下并打开在线编辑器。")}
          </>
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setNewFileOpen(false)}>
              {t("取消")}
            </Button>
            <Button
              type="submit"
              form="new-file-form"
              variant="primary"
              loading={creatingFile}
              disabled={!newFileName.trim()}
            >
              {t("新建并编辑")}
            </Button>
          </>
        }
      >
        <form id="new-file-form" onSubmit={createFile}>
          <Field label={t("文件名称")} htmlFor="new-file-name">
            <Input
              id="new-file-name"
              value={newFileName}
              onChange={(e) => setNewFileName(e.target.value)}
              placeholder={t("例如 server.properties")}
              autoComplete="off"
              autoFocus
            />
          </Field>
        </form>
      </Modal>

      <Modal
        open={folderOpen}
        onClose={() => setFolderOpen(false)}
        title={t("新建文件夹")}
        description={
          <>
            {t("将创建在")} <Mono>{dir === "." ? t("根目录") : dir}</Mono> {t("下。")}
          </>
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setFolderOpen(false)}>
              {t("取消")}
            </Button>
            <Button
              type="submit"
              form="new-folder-form"
              variant="primary"
              loading={creating}
              disabled={!folderName.trim()}
            >
              {t("新建")}
            </Button>
          </>
        }
      >
        <form id="new-folder-form" onSubmit={createFolder}>
          <Field label={t("文件夹名称")} htmlFor="new-folder-name">
            <Input
              id="new-folder-name"
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
              placeholder={t("例如 plugins")}
              autoComplete="off"
              autoFocus
            />
          </Field>
        </form>
      </Modal>

      <Modal
        open={!!toRename}
        onClose={() => {
          if (!renaming) setToRename(null);
        }}
        title={toRename?.isDir ? t("重命名文件夹") : t("重命名文件")}
        description={
          <>
            {t("原名称：")}<Mono>{toRename?.name}</Mono>
          </>
        }
        footer={
          <>
            <Button variant="ghost" disabled={renaming} onClick={() => setToRename(null)}>
              {t("取消")}
            </Button>
            <Button
              type="submit"
              form="rename-file-form"
              variant="primary"
              loading={renaming}
              disabled={!renameValue.trim() || renameValue.trim() === toRename?.name}
            >
              {t("确认重命名")}
            </Button>
          </>
        }
      >
        <form id="rename-file-form" onSubmit={(e) => void submitRename(e)}>
          <Field label={t("新名称")} htmlFor="rename-file-name">
            <Input
              id="rename-file-name"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              placeholder={t("输入新名称")}
              autoComplete="off"
              autoFocus
            />
          </Field>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!toDelete}
        title={tf("删除{v0} {v1}？", { v0: toDelete?.isDir ? t("文件夹") : t("文件"), v1: toDelete?.name ?? "" })}
        body={toDelete?.isDir ? t("文件夹里的所有内容都会被删除，且无法恢复。") : t("删除后无法恢复。")}
        confirmLabel={t("删除")}
        danger
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onClose={() => setToDelete(null)}
      />

      <ConfirmDialog
        open={discardOpen}
        title={t("放弃未保存的修改？")}
        body={t("关闭后未保存的修改将丢失。")}
        confirmLabel={t("放弃修改")}
        danger
        onConfirm={() => {
          setDiscardOpen(false);
          setEditing(null);
        }}
        onClose={() => setDiscardOpen(false)}
      />
    </div>
  );
}
