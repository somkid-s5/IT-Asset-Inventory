"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { usePageHeader } from "@/contexts/PageHeaderContext";
import { useAuth } from "@/contexts/AuthContext";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import api from "@/services/api";
import {
  ArrowLeft,
  Boxes,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  Eye,
  EyeOff,
  FolderTree,
  Globe,
  HardDrive,
  ImageIcon,
  LaptopMinimal,
  LoaderCircle,
  MapPin,
  Network,
  Paperclip,
  PenLine,
  Pin,
  PinOff,
  Plus,
  Shield,
  StickyNote,
  Trash2,
  Waypoints,
  Hash,
  Upload,
  Download,
  X,
  Building2,
  History,
  Info,
  Maximize2,
  Type,
  Bold,
  Italic,
  List,
  ListOrdered,
  Link as LinkIcon,
  Quote,
  User,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { motion, AnimatePresence } from "framer-motion";

import { Badge } from "@/components/ui/badge";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import { InventoryDocuments } from "@/components/InventoryDocuments";
import {
  InventoryQueryStateView,
  RecordStatusBadge,
} from "@/components/inventory";
import { AssetFormDialog } from "@/components/LazyLoadedDialogs";
import { useInventoryQueryState } from "@/lib/inventory-query-state";
import {
  HARDWARE_SPEC_GROUPS,
  normalizeSpecKey,
  type HardwareSpecGroup,
} from "@/lib/asset-specs";
import { getAssetTypeLabel, type AssetType } from "@/lib/asset-presentation";
import { getDatabaseStatusLabel } from "@/lib/inventory-presentation";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";

type AssetStatus =
  "ACTIVE" | "INACTIVE" | "MAINTENANCE" | "DECOMMISSIONED" | "ARCHIVED";

interface AssetCredential {
  id: string;
  username: string;
  password?: string;
  type?: string | null;
  nodeLabel?: string | null;
  manageType?: string | null;
  version?: string | null;
  lastChangedDate?: string | null;
}

interface AssetIpAllocation {
  id?: string;
  address: string;
  type?: string | null;
  nodeLabel?: string | null;
  manageType?: string | null;
  version?: string | null;
  /** @deprecated legacy compatibility */
  credentialId?: string | null;
  credentialIds?: string[];
}

interface NoteAuthor {
  id: string;
  displayName: string;
  avatarSeed: string;
}

interface AssetNote {
  id: string;
  content: string;
  isPinned: boolean;
  createdByUser: NoteAuthor;
  createdAt: string;
  updatedAt: string;
}

interface AssetAttachment {
  id: string;
  filename: string;
  storedPath: string;
  mimeType: string;
  sizeBytes: number;
  createdByUser: NoteAuthor;
  createdAt: string;
}

interface Asset {
  id: string;
  assetId?: string | null;
  name: string;
  type: AssetType;
  status?: AssetStatus | null;
  updatedAt?: string;
  ipAllocations?: AssetIpAllocation[];
  rack?: string | null;
  location?: string | null;
  manageType?: string | null;
  brandModel?: string | null;
  sn?: string | null;
  environment?: string | null;
  department?: string | null;
  owner?: string | null;
  responsibleParty?: string | null;
  vendor?: string | null;
  purchaseDate?: string | null;
  warrantyExpiration?: string | null;
  osVersion?: string | null;
  dependencies?: string | null;
  credentials?: AssetCredential[];
  customMetadata?: Record<string, unknown> | null;
  parentId?: string | null;
  parent?: { id: string; name: string; type: AssetType } | null;
  children?: { id: string; name: string; type: AssetType }[];
  hostedDatabases?: Array<{
    id: string;
    name: string;
    engine: string;
    environment: string | null;
    status: string | null;
  }>;
  _count?: { hostedDatabases: number };
  componentLinks?: Array<{
    componentId: string;
    relationType: string;
    responsibleParty?: string | null;
    component: {
      id: string;
      name: string;
      environment: {
        id: string;
        name: string;
        application: {
          id: string;
          name: string;
          technicalOwner?: string | null;
          businessUnit?: string | null;
        };
      };
    };
  }>;
  notes?: AssetNote[];
  attachments?: AssetAttachment[];
  documentLinks?: Array<{ id: string; title: string; updatedAt?: string }>;
}

interface AccessRow {
  key: string;
  nodeLabel: string;
  label: string;
  addresses: string[];
  methods: string[];
  version?: string;
  credentials: AssetCredential[];
}

function getAssetStyle(type: AssetType) {
  switch (type) {
    case "SERVER":
      return {
        icon: <HardDrive className="h-6 w-6" />,
        bg: "bg-gradient-to-br from-primary to-info",
        label: "Server",
      };
    case "STORAGE":
      return {
        icon: <Database className="h-6 w-6" />,
        bg: "bg-gradient-to-br from-info to-primary",
        label: "Storage",
      };
    case "SWITCH":
      return {
        icon: <Shield className="h-6 w-6" />,
        bg: "bg-gradient-to-br from-warning to-critical",
        label: "Switch",
      };
    case "SP":
      return {
        icon: <LaptopMinimal className="h-6 w-6" />,
        bg: "bg-gradient-to-br from-muted-foreground to-muted",
        label: "Service Processor",
      };
    case "NETWORK":
      return {
        icon: <Network className="h-6 w-6" />,
        bg: "bg-gradient-to-br from-success to-info",
        label: "Network",
      };
    default:
      return {
        icon: <Boxes className="h-6 w-6" />,
        bg: "bg-gradient-to-br from-muted-foreground to-muted",
        label: "Asset",
      };
  }
}

function extractMethods(...values: Array<string | null | undefined>) {
  const tokens = new Set<string>();
  const sources = values
    .filter(Boolean)
    .join(",")
    .split(/[,\s/|]+/)
    .map((token) => token.trim().toUpperCase())
    .filter(Boolean);
  sources.forEach((token) => {
    if (
      ["WEB", "HTTPS", "HTTP", "SSH", "API", "CLI", "SNMP", "CONSOLE"].includes(
        token,
      )
    ) {
      tokens.add(token === "HTTPS" || token === "HTTP" ? "WEB" : token);
    }
  });
  return Array.from(tokens);
}

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function getHardwareSpecValue(
  metadata: Record<string, unknown> | null | undefined,
  groupKey: string,
  fieldKey: string,
) {
  const storedSpecifications = metadata?.hardwareSpecifications;
  const storedGroup =
    storedSpecifications &&
    typeof storedSpecifications === "object" &&
    !Array.isArray(storedSpecifications)
      ? (storedSpecifications as Record<string, unknown>)[groupKey]
      : undefined;
  let entry =
    storedGroup &&
    typeof storedGroup === "object" &&
    !Array.isArray(storedGroup)
      ? (storedGroup as Record<string, unknown>)[fieldKey]
      : undefined;

  if (entry === undefined && fieldKey === "configuration") {
    const legacyValue = metadata?.[groupKey];
    if (typeof legacyValue === "string" || typeof legacyValue === "number")
      entry = legacyValue;
  }
  if (
    entry === undefined &&
    groupKey === "disk" &&
    fieldKey === "rawCapacity"
  ) {
    const legacyValue = Object.entries(metadata ?? {}).find(
      ([name]) => normalizeSpecKey(name) === "total_capacity",
    )?.[1];
    if (typeof legacyValue === "string" || typeof legacyValue === "number")
      entry = legacyValue;
  }
  if (entry === null || entry === undefined || entry === "") return "--";
  return typeof entry === "object" ? JSON.stringify(entry) : String(entry);
}

function getHardwareSpecSummary(
  metadata: Record<string, unknown> | null | undefined,
  group: HardwareSpecGroup,
) {
  const value = (fieldKey: string) => {
    const result = getHardwareSpecValue(metadata, group.key, fieldKey);
    return result === "--" ? undefined : result;
  };
  const values = group.fields.map(({ key }) => value(key));
  if (group.key === "raid") {
    const summary = values.filter(Boolean).join(" / ");
    return summary || "N/A";
  }
  if (!values.some(Boolean)) return "--";

  switch (group.key) {
    case "cpu":
      return [
        value("totalSockets") && `${value("totalSockets")} sockets`,
        value("socketsUsed") && `${value("socketsUsed")} used`,
        value("configuration"),
        value("totalCores") && `${value("totalCores")} cores`,
        value("totalThreads") && `${value("totalThreads")} threads`,
      ]
        .filter(Boolean)
        .join(" / ");
    case "ram":
      return [
        value("totalSlots") && `${value("totalSlots")} slots`,
        value("slotsUsed") && `${value("slotsUsed")} used`,
        value("configuration"),
        value("installedCapacity") && `${value("installedCapacity")} installed`,
        value("maximumCapacity") && `${value("maximumCapacity")} max`,
      ]
        .filter(Boolean)
        .join(" / ");
    case "disk":
      return [
        value("totalBays") && `${value("totalBays")} bays`,
        value("baysUsed") && `${value("baysUsed")} used`,
        value("configuration"),
        value("rawCapacity") && `${value("rawCapacity")} raw`,
        value("usableCapacity") && `${value("usableCapacity")} usable`,
      ]
        .filter(Boolean)
        .join(" / ");
    case "power":
      return [
        value("totalSlots") && `${value("totalSlots")} slots`,
        value("installed") && `${value("installed")} installed`,
        value("configuration"),
        value("ratedPower") && `${value("ratedPower")} total`,
        value("redundancy"),
      ]
        .filter(Boolean)
        .join(" / ");
    case "networkPorts":
      return [
        value("totalPorts") && `${value("totalPorts")} ports`,
        value("portsUsed") && `${value("portsUsed")} used`,
        value("configuration"),
        value("availablePorts") && `${value("availablePorts")} available`,
        value("totalBandwidth"),
      ]
        .filter(Boolean)
        .join(" / ");
    case "expansionSlots":
      return [
        value("totalSlots") && `${value("totalSlots")} slots`,
        value("slotsUsed") && `${value("slotsUsed")} used`,
        value("configuration"),
        value("availableSlots") && `${value("availableSlots")} available`,
        value("slotType"),
      ]
        .filter(Boolean)
        .join(" / ");
    case "quantity":
      return [
        value("totalUnits") && `${value("totalUnits")} total`,
        value("unitsInstalled") && `${value("unitsInstalled")} installed`,
        value("configuration"),
        value("spareUnits") && `${value("spareUnits")} spare`,
        value("notes"),
      ]
        .filter(Boolean)
        .join(" / ");
    case "formFactor":
      return [
        value("configuration"),
        value("rackUnits"),
        value("dimensions"),
        value("weight"),
        value("mounting"),
      ]
        .filter(Boolean)
        .join(" / ");
    default:
      return values.filter(Boolean).join(" / ");
  }
}

function formatRelativeTime(dateStr: string) {
  const date = new Date(dateStr);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return date.toLocaleDateString();
}

function getApiBase() {
  if (typeof window !== "undefined") {
    if (process.env.NODE_ENV === "production") {
      return "/api";
    }
    return `${window.location.protocol}//${window.location.hostname}:3001/api`;
  }
  if (process.env.NEXT_PUBLIC_API_URL) return process.env.NEXT_PUBLIC_API_URL;
  return "http://backend:3001/api";
}

// ─── Attachments & Gallery Section ──────────────────────────────────────────
function AttachmentsSection({
  assetId,
  initialAttachments,
  failedUploads,
  setFailedUploads,
  uploadRequestKeys,
}: {
  assetId: string;
  initialAttachments: AssetAttachment[];
  failedUploads: File[];
  setFailedUploads: Dispatch<SetStateAction<File[]>>;
  uploadRequestKeys: WeakMap<File, string>;
}) {
  const queryClient = useQueryClient();
  const [uploading, setUploading] = useState(false);
  const uploadInProgressRef = useRef(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const photoLightboxRef = useRef<HTMLDivElement | null>(null);
  const photoCloseButtonRef = useRef<HTMLButtonElement | null>(null);
  const photoOpenerRef = useRef<HTMLButtonElement | null>(null);
  const lightboxWasOpenRef = useRef(false);
  const isLightboxOpen = lightboxIndex !== null;
  const [selectedAlbum, setSelectedAlbum] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newAlbumName, setNewAlbumName] = useState("");

  useEffect(() => {
    if (isLightboxOpen) {
      photoCloseButtonRef.current?.focus({ preventScroll: true });
      lightboxWasOpenRef.current = true;
      return;
    }
    if (lightboxWasOpenRef.current) {
      if (photoOpenerRef.current?.isConnected) {
        photoOpenerRef.current.focus({ preventScroll: true });
      } else {
        document.getElementById("main-content")?.focus({ preventScroll: true });
      }
      lightboxWasOpenRef.current = false;
    }
    photoOpenerRef.current = null;
  }, [isLightboxOpen]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const parseAlbumAndName = (filename: string) => {
    const match = filename.match(/^\[(.*?)\]\s*(.*)$/);
    if (match) {
      return { album: match[1].trim(), displayName: match[2].trim() };
    }
    return { album: "General", displayName: filename };
  };

  const isImage = (mimeType: string) =>
    mimeType.startsWith("image/") && mimeType !== "image/svg+xml";
  const photos = initialAttachments.filter((a) => isImage(a.mimeType));
  const documents = initialAttachments.filter((a) => !isImage(a.mimeType));

  const parsedPhotos = useMemo(() => {
    return photos.map((photo) => {
      const { album, displayName } = parseAlbumAndName(photo.filename);
      return {
        ...photo,
        album,
        displayName,
      };
    });
  }, [photos]);

  const albums = useMemo(() => {
    const set = new Set<string>();
    parsedPhotos.forEach((p) => set.add(p.album));
    return Array.from(set);
  }, [parsedPhotos]);

  const activePhotos = useMemo(() => {
    if (!selectedAlbum) return [];
    return parsedPhotos.filter((p) => p.album === selectedAlbum);
  }, [parsedPhotos, selectedAlbum]);

  const uploadPreparedFiles = async (files: File[]) => {
    if (files.length === 0 || uploadInProgressRef.current) return;
    uploadInProgressRef.current = true;
    setUploading(true);
    try {
      const outcomes = await Promise.allSettled(files.map(async (file) => {
        const formData = new FormData();
        formData.append("file", file);
        let idempotencyKey = uploadRequestKeys.get(file);
        if (!idempotencyKey) {
          idempotencyKey = crypto.randomUUID();
          uploadRequestKeys.set(file, idempotencyKey);
        }
        await api.post(`/assets/${assetId}/attachments`, formData, {
          headers: {
            "Content-Type": "multipart/form-data",
            "Idempotency-Key": idempotencyKey,
          },
        });
      }));
      const successfulFiles = files.filter((_, index) => outcomes[index].status === "fulfilled");
      const unsuccessfulFiles = files.filter((_, index) => outcomes[index].status === "rejected");
      const attemptedKeys = new Set(files.map((file) => `${file.name}:${file.size}:${file.lastModified}`));
      setFailedUploads((previous) => [
        ...previous.filter((file) => !attemptedKeys.has(`${file.name}:${file.size}:${file.lastModified}`)),
        ...unsuccessfulFiles.filter((file) => !previous.some((item) => `${item.name}:${item.size}:${item.lastModified}` === `${file.name}:${file.size}:${file.lastModified}`)),
      ]);

      if (successfulFiles.length > 0) {
        void queryClient.invalidateQueries({ queryKey: ["asset", assetId] });
        toast.success(`${successfulFiles.length} file${successfulFiles.length === 1 ? "" : "s"} uploaded successfully`);
        if (showCreateForm && newAlbumName.trim()) setSelectedAlbum(newAlbumName.trim());
        setNewAlbumName("");
        setShowCreateForm(false);
      }
      if (unsuccessfulFiles.length > 0) {
        toast.error(`${unsuccessfulFiles.length} file${unsuccessfulFiles.length === 1 ? "" : "s"} failed. Retry the failed files below.`);
      }

    } finally {
      uploadInProgressRef.current = false;
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const prepareAndUpload = (fileList: FileList | null) => {
    if (!fileList?.length) return;
    const album = showCreateForm && newAlbumName.trim() ? newAlbumName.trim() : selectedAlbum;
    const prepared = Array.from(fileList).map((file) => {
      if (!album || !file.type.startsWith("image/")) return file;
      return new File([file], `[${album}] ${file.name}`, { type: file.type, lastModified: file.lastModified });
    });
    void uploadPreparedFiles(prepared);
  };

  const retryFailedUploads = () => void uploadPreparedFiles(failedUploads);

  const handleDelete = async (id: string) => {
    if (!window.confirm("Are you sure you want to delete this attachment?"))
      return;
    try {
      await api.delete(`/assets/${assetId}/attachments/${id}`);
      queryClient.invalidateQueries({ queryKey: ["asset", assetId] });
      toast.success("Attachment deleted");
    } catch {
      toast.error("Failed to delete attachment");
    }
  };

  const getUrl = (storedPath: string) =>
    `${getApiBase()}/assets/uploads/${storedPath.split("/").pop()}`;

  const handleDownload = async (attachmentId: string, filename: string) => {
    const downloadPromise = (async () => {
      const response = await api.get(
        `/assets/${assetId}/attachments/${attachmentId}/download`,
        {
          responseType: "blob",
        },
      );
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute("download", filename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    })();

    toast.promise(downloadPromise, {
      loading: `Preparing ${filename}...`,
      success: `Download started for ${filename}!`,
      error: `Failed to download ${filename}`,
    });
  };

  return (
    <div className="space-y-8">
      {failedUploads.length > 0 && (
        <div role="status" className="flex flex-col gap-3 rounded-xl border border-warning/30 bg-warning/5 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold">{failedUploads.length} attachment{failedUploads.length === 1 ? "" : "s"} still need upload</p>
            <p className="mt-1 text-xs text-muted-foreground">Completed uploads are already saved. Retry only the files listed here.</p>
            <ul className="mt-2 list-inside list-disc text-xs text-muted-foreground">
              {failedUploads.map((file) => <li key={`${file.name}:${file.size}:${file.lastModified}`}>{file.name}</li>)}
            </ul>
          </div>
          <Button type="button" variant="outline" onClick={retryFailedUploads} disabled={uploading}>
            {uploading ? "Uploading…" : "Retry failed uploads"}
          </Button>
        </div>
      )}
      {/* ── Photos Gallery (LINE Album Style) ── */}
      <section className="space-y-4">
        {selectedAlbum === null ? (
          // MAIN ALBUM GRID VIEW
          <>
            <div className="flex flex-wrap items-center justify-between gap-4 px-1">
              <div className="flex items-center gap-2">
                <ImageIcon className="h-4 w-4 text-primary" />
                <h2 className="text-sm font-bold tracking-tight text-foreground text-opacity-90">
                  Hardware Photos
                </h2>
                {photos.length > 0 && (
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary">
                    {photos.length}
                  </span>
                )}
              </div>

              {albums.length > 0 &&
                (!showCreateForm ? (
                  <button
                    onClick={() => setShowCreateForm(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-primary/30 bg-primary/5 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/10"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Create Album
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <div className="flex flex-col gap-1">
                      <label htmlFor="photo-album-name" className="text-[11px] font-semibold text-muted-foreground">Album name</label>
                      <input
                        id="photo-album-name"
                        type="text"
                        placeholder="e.g. Chassis Front"
                        value={newAlbumName}
                        onChange={(e) => setNewAlbumName(e.target.value)}
                        className="rounded-xl border border-border/80 bg-background/50 px-3 py-1.5 text-xs text-foreground placeholder-muted-foreground focus:border-primary/45 focus:outline-none max-w-[160px] sm:max-w-[200px]"
                      />
                    </div>
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploading || !newAlbumName.trim()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/95 disabled:opacity-50"
                    >
                      {uploading ? (
                        <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Upload className="h-3.5 w-3.5" />
                      )}
                      Select Photo
                    </button>
                    <button
                      onClick={() => {
                        setShowCreateForm(false);
                        setNewAlbumName("");
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-3 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted"
                    >
                      Cancel
                    </button>
                  </div>
                ))}
            </div>

            {albums.length === 0 ? (
              // EMPTY STATE
              <div className="glass-card flex min-h-[220px] flex-col items-center justify-center gap-4 p-6 text-center">
                <div className="rounded-full bg-muted p-4">
                  <ImageIcon className="h-8 w-8 text-muted-foreground/60" />
                </div>
                {!showCreateForm ? (
                  <>
                    <div className="space-y-1">
                      <h3 className="text-sm font-bold text-foreground">
                        No albums created yet
                      </h3>
                      <p className="text-xs text-muted-foreground max-w-[280px]">
                        Create an album to organize hardware photos by chassis
                        parts or components.
                      </p>
                    </div>
                    <button
                      onClick={() => setShowCreateForm(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground shadow-lg hover:bg-primary/90 transition-all active:scale-95"
                    >
                      <Plus className="h-4 w-4" />
                      Create Album
                    </button>
                  </>
                ) : (
                  <div className="space-y-3">
                    <div className="space-y-1">
                      <h3 className="text-sm font-bold text-foreground">
                        Create New Album
                      </h3>
                      <p className="text-xs text-muted-foreground">
                        Enter a name for the new album and select the first
                        photo.
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row items-center gap-2 justify-center">
                      <div className="flex w-full flex-col gap-1 sm:w-auto">
                        <label htmlFor="photo-album-name" className="text-left text-[11px] font-semibold text-muted-foreground">Album name</label>
                        <input
                          id="photo-album-name"
                          type="text"
                          placeholder="e.g. Chassis Front"
                          value={newAlbumName}
                          onChange={(e) => setNewAlbumName(e.target.value)}
                          className="rounded-xl border border-border/80 bg-background/50 px-3 py-1.5 text-xs text-foreground placeholder-muted-foreground focus:border-primary/45 focus:outline-none w-full sm:max-w-[200px]"
                        />
                      </div>
                      <div className="flex items-center gap-2 w-full sm:w-auto justify-center">
                        <button
                          onClick={() => fileInputRef.current?.click()}
                          disabled={uploading || !newAlbumName.trim()}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/95 disabled:opacity-50 shrink-0"
                        >
                          {uploading ? (
                            <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Upload className="h-3.5 w-3.5" />
                          )}
                          Select Photo
                        </button>
                        <button
                          onClick={() => {
                            setShowCreateForm(false);
                            setNewAlbumName("");
                          }}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-3 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              // ALBUM GRID
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                {albums.map((albumName) => {
                  const albumPhotos = parsedPhotos.filter(
                    (p) => p.album === albumName,
                  );
                  const coverPhoto = albumPhotos[0];
                  return (
                    <motion.button
                      key={albumName}
                      type="button"
                      whileHover={{ y: -4 }}
                      onClick={() => setSelectedAlbum(albumName)}
                      aria-label={`Open ${albumName} album, ${albumPhotos.length} ${albumPhotos.length === 1 ? "photo" : "photos"}`}
                      className="group relative aspect-square w-full cursor-pointer overflow-hidden rounded-2xl border border-border/60 bg-muted/20 p-0 text-left shadow-sm transition-all hover:border-primary/45 hover:shadow-md"
                    >
                      {coverPhoto ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={getUrl(coverPhoto.storedPath)}
                          alt={albumName}
                          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-muted/40">
                          <ImageIcon className="h-8 w-8 text-muted-foreground/45" />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent transition-opacity group-hover:from-black/90"></div>

                      <div className="absolute bottom-0 left-0 right-0 p-3.5 text-white">
                        <h3 className="truncate text-xs font-bold tracking-tight text-white/95">
                          {albumName}
                        </h3>
                        <p className="text-[10px] font-medium text-white/70 mt-0.5">
                          {albumPhotos.length}{" "}
                          {albumPhotos.length === 1 ? "photo" : "photos"}
                        </p>
                      </div>
                    </motion.button>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          // INNER ALBUM GRID VIEW
          <>
            <div className="flex flex-wrap items-center justify-between gap-4 px-1">
              <div className="space-y-1">
                <button
                  onClick={() => setSelectedAlbum(null)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground"
                >
                  &lt; Back to Albums
                </button>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-bold tracking-tight text-foreground">
                    {selectedAlbum}
                  </h2>
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary">
                    {activePhotos.length}
                  </span>
                </div>
              </div>

              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                className="inline-flex items-center gap-1.5 rounded-xl border border-primary/30 bg-primary/5 px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/10 disabled:opacity-50"
              >
                {uploading ? (
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                Add Photo
              </button>
            </div>

            <div
              className={cn(
                "glass-card p-4",
                activePhotos.length === 0 &&
                  "flex min-h-[140px] items-center justify-center",
              )}
            >
              {activePhotos.length === 0 ? (
                <div className="flex flex-col items-center gap-2 text-center text-muted-foreground">
                  <div className="rounded-full bg-muted p-3">
                    <ImageIcon className="h-6 w-6" />
                  </div>
                  <p className="text-xs font-medium">
                    No photos in this album yet
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                  {activePhotos.map((photo, idx) => (
                    <motion.div
                      key={photo.id}
                      whileHover={{ y: -2 }}
                      className="group relative aspect-square cursor-zoom-in overflow-hidden rounded-xl border border-border/60 bg-muted/30 shadow-sm transition-all hover:border-primary/40 hover:shadow-md"
                    >
                      <button
                        type="button"
                        aria-label={`View photo ${photo.displayName}`}
                        onClick={(event) => {
                          photoOpenerRef.current = event.currentTarget;
                          setLightboxIndex(idx);
                        }}
                        className="absolute inset-0 z-0 h-full w-full cursor-zoom-in p-0"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={getUrl(photo.storedPath)}
                          alt=""
                          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-110"
                        />
                      </button>
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 z-[1] bg-gradient-to-t from-black/60 via-transparent to-transparent opacity-0 transition-opacity group-hover:opacity-100"
                      >
                        <div className="absolute bottom-2 left-2 right-2 truncate text-[10px] font-medium text-white">
                          {photo.displayName}
                        </div>
                      </div>
                      <div className="absolute right-2 top-2 z-10 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDownload(
                              photo.id,
                              photo.displayName || photo.filename,
                            );
                          }}
                          className="flex h-6 w-6 items-center justify-center rounded-lg bg-black/60 text-white backdrop-blur-sm transition-all hover:bg-black/85"
                          aria-label={`Download photo ${photo.displayName}`}
                          title={`Download ${photo.displayName}`}
                        >
                          <Download className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDelete(photo.id);
                          }}
                          className="flex h-6 w-6 items-center justify-center rounded-lg bg-destructive/80 text-white backdrop-blur-sm transition-all hover:bg-destructive"
                          aria-label={`Delete photo ${photo.displayName}`}
                          title={`Delete ${photo.displayName}`}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </motion.div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </section>

      {/* ── Documents Section ── */}
      <section className="space-y-4">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2">
            <Paperclip className="h-4 w-4 text-muted-foreground" />
            <h2 className="text-sm font-bold tracking-tight text-foreground text-opacity-90">
              Documents & Files
            </h2>
            {documents.length > 0 && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-bold text-muted-foreground">
                {documents.length}
              </span>
            )}
          </div>
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-3 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted disabled:opacity-50"
          >
            {uploading ? (
              <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Upload className="h-3.5 w-3.5" />
            )}
            Upload File
          </button>
        </div>

        <div className="glass-card p-2">
          {documents.length === 0 ? (
            <div className="py-8 text-center text-xs text-muted-foreground font-medium italic">
              No additional documents linked
            </div>
          ) : (
            <div className="divide-y divide-border/40">
              {documents.map((doc) => (
                <div
                  key={doc.id}
                  className="group flex items-center justify-between p-3 transition-colors hover:bg-muted/30 first:rounded-t-lg last:rounded-b-lg"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground group-hover:bg-primary/10 group-hover:text-primary transition-colors">
                      <Paperclip className="h-4.5 w-4.5" />
                    </div>
                    <div className="min-w-0">
                      <a
                        href={`${getApiBase()}/assets/${assetId}/attachments/${doc.id}/download`}
                        target="_blank"
                        rel="noreferrer"
                        className="block truncate text-sm font-semibold text-foreground hover:text-primary transition-colors"
                      >
                        {doc.filename}
                      </a>
                      <div className="flex items-center gap-2 text-[10px] font-medium text-muted-foreground">
                        <span>{formatFileSize(doc.sizeBytes)}</span>
                        <span>•</span>
                        <span>
                          {doc.mimeType.split("/").pop()?.toUpperCase()}
                        </span>
                        <span>•</span>
                        <span>{formatRelativeTime(doc.createdAt)}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button
                      onClick={() => void handleDownload(doc.id, doc.filename)}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                      title="Download"
                    >
                      <Upload className="h-3.5 w-3.5 rotate-180" />
                    </button>
                    <button
                      onClick={() => void handleDelete(doc.id)}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground hover:bg-destructive/5 hover:text-destructive transition-colors"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Enhanced Lightbox */}
      <AnimatePresence>
        {lightboxIndex !== null && activePhotos[lightboxIndex] && (
          <motion.div
            ref={photoLightboxRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="asset-photo-lightbox-title"
            tabIndex={-1}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setLightboxIndex(null);
                return;
              }
              if (event.key === "ArrowLeft" && activePhotos.length > 1) {
                event.preventDefault();
                setLightboxIndex((lightboxIndex - 1 + activePhotos.length) % activePhotos.length);
                return;
              }
              if (event.key === "ArrowRight" && activePhotos.length > 1) {
                event.preventDefault();
                setLightboxIndex((lightboxIndex + 1) % activePhotos.length);
                return;
              }
              if (event.key === "Tab") {
                const controls = Array.from(photoLightboxRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]') ?? []);
                const first = controls[0];
                const last = controls[controls.length - 1];
                if (first && last && event.shiftKey && (document.activeElement === first || !photoLightboxRef.current?.contains(document.activeElement))) {
                  event.preventDefault();
                  last.focus();
                } else if (first && last && !event.shiftKey && (document.activeElement === last || !photoLightboxRef.current?.contains(document.activeElement))) {
                  event.preventDefault();
                  first.focus();
                }
              }
            }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-black/95 backdrop-blur-md p-4 sm:p-8"
          >
            <div className="absolute top-0 left-0 right-0 p-4 flex items-center justify-between bg-gradient-to-b from-black/60 to-transparent text-white z-10">
              <div className="flex flex-col">
                <span id="asset-photo-lightbox-title" className="text-sm font-bold tracking-tight">
                  {activePhotos[lightboxIndex].displayName ||
                    activePhotos[lightboxIndex].filename}
                </span>
                <span className="text-[10px] opacity-70">
                  {formatFileSize(activePhotos[lightboxIndex].sizeBytes)} •{" "}
                  {formatRelativeTime(activePhotos[lightboxIndex].createdAt)}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void handleDownload(
                      activePhotos[lightboxIndex].id,
                      activePhotos[lightboxIndex].displayName ||
                        activePhotos[lightboxIndex].filename,
                    )
                  }
                  className="h-10 w-10 flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 transition-colors text-white"
                  aria-label={`Download ${activePhotos[lightboxIndex].displayName || activePhotos[lightboxIndex].filename}`}
                  title="Download photo"
                >
                  <Download className="h-5 w-5" />
                </button>
                <button
                  ref={photoCloseButtonRef}
                  type="button"
                  onClick={() => setLightboxIndex(null)}
                  aria-label="Close photo preview"
                  title="Close photo preview"
                  className="h-10 w-10 flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 transition-colors"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <motion.div
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 20 }}
              className="relative max-h-[80vh] w-full flex items-center justify-center"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={getUrl(activePhotos[lightboxIndex].storedPath)}
                alt={activePhotos[lightboxIndex].displayName || activePhotos[lightboxIndex].filename}
                className="max-h-full max-w-full rounded-lg object-contain shadow-2xl shadow-primary/20 border border-white/10"
              />

              {activePhotos.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxIndex(
                        (lightboxIndex - 1 + activePhotos.length) %
                          activePhotos.length,
                      )
                    }
                    className="absolute left-0 sm:-left-12 h-12 w-12 flex items-center justify-center rounded-full bg-white/5 hover:bg-white/10 text-white transition-all"
                    aria-label="Previous photo"
                    title="Previous photo"
                  >
                    <ChevronRight className="h-6 w-6 rotate-180" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxIndex(
                        (lightboxIndex + 1) % activePhotos.length,
                      )
                    }
                    className="absolute right-0 sm:-right-12 h-12 w-12 flex items-center justify-center rounded-full bg-white/5 hover:bg-white/10 text-white transition-all"
                    aria-label="Next photo"
                    title="Next photo"
                  >
                    <ChevronRight className="h-6 w-6" />
                  </button>
                </>
              )}
            </motion.div>

            <div className="absolute bottom-8 flex items-center gap-4">
              <a
                href={getUrl(activePhotos[lightboxIndex].storedPath)}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-2 rounded-full bg-primary px-6 py-2.5 text-sm font-bold text-primary-foreground shadow-lg hover:bg-primary/90 transition-all active:scale-95"
              >
                <Eye className="h-4 w-4" /> Open Original
              </a>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <input
        type="file"
        ref={fileInputRef}
        onChange={(e) => prepareAndUpload(e.target.files)}
        className="hidden"
        aria-hidden="true"
        multiple
      />
    </div>
  );
}

// Remove duplicate MarkdownRenderer

// ─── Notes Section ─────────────────────────────────────────────────────────
function NotesSection({
  assetId,
  initialNotes,
}: {
  assetId: string;
  initialNotes: AssetNote[];
}) {
  const queryClient = useQueryClient();
  const [newContent, setNewContent] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  const [fullScreenMode, setFullScreenMode] = useState<"view" | "edit" | null>(
    null,
  );
  const [activeNote, setActiveNote] = useState<AssetNote | null>(null);
  const [previewMode, setPreviewMode] = useState(false);

  const sortedNotes = useMemo(
    () =>
      [...initialNotes].sort((a, b) => {
        if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
        return (
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
      }),
    [initialNotes],
  );

  const handleAdd = useCallback(
    async (content?: string) => {
      const finalContent = content || newContent;
      if (!finalContent.trim()) return;
      setSubmitting(true);
      try {
        await api.post(`/assets/${assetId}/notes`, {
          content: finalContent.trim(),
        });
        queryClient.invalidateQueries({ queryKey: ["asset", assetId] });
        setNewContent("");
        toast.success("Note added");
        return true;
      } catch {
        toast.error("Failed to add note");
        return false;
      } finally {
        setSubmitting(false);
      }
    },
    [assetId, newContent, queryClient],
  );

  const handleEditSave = async (noteId: string, content: string) => {
    if (!content.trim()) return;
    try {
      await api.patch(`/assets/${assetId}/notes/${noteId}`, {
        content: content.trim(),
      });
      queryClient.invalidateQueries({ queryKey: ["asset", assetId] });
      setEditingId(null);
      toast.success("Note updated");
      return true;
    } catch {
      toast.error("Failed to update note");
      return false;
    }
  };

  const handleTogglePin = async (note: AssetNote) => {
    try {
      await api.patch(`/assets/${assetId}/notes/${note.id}`, {
        isPinned: !note.isPinned,
      });
      queryClient.invalidateQueries({ queryKey: ["asset", assetId] });
      toast.success(note.isPinned ? "Note unpinned" : "Note pinned");
    } catch {
      toast.error("Failed to update note");
    }
  };

  const handleDelete = async (noteId: string) => {
    if (!window.confirm("Are you sure you want to delete this note?")) return;
    try {
      await api.delete(`/assets/${assetId}/notes/${noteId}`);
      queryClient.invalidateQueries({ queryKey: ["asset", assetId] });
      toast.success("Note deleted");
    } catch {
      toast.error("Failed to delete note");
    }
  };

  const insertMarkdown = (
    tag: string,
    textareaId: string,
    isEdit: boolean = false,
  ) => {
    const textarea = document.getElementById(textareaId) as HTMLTextAreaElement;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const text = isEdit ? editContent : newContent;
    const selectedText = text.substring(start, end);

    let replacement = "";
    switch (tag) {
      case "bold":
        replacement = `**${selectedText || "bold text"}**`;
        break;
      case "italic":
        replacement = `*${selectedText || "italic text"}*`;
        break;
      case "h2":
        replacement = `\n## ${selectedText || "Heading"}\n`;
        break;
      case "ul":
        replacement = `\n- ${selectedText || "item"}\n`;
        break;
      case "ol":
        replacement = `\n1. ${selectedText || "item"}\n`;
        break;
      case "link":
        replacement = `[${selectedText || "link text"}](url)`;
        break;
      case "quote":
        replacement = `\n> ${selectedText || "quote"}\n`;
        break;
    }

    const newText =
      text.substring(0, start) + replacement + text.substring(end);
    if (isEdit) setEditContent(newText);
    else setNewContent(newText);

    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(
        start + replacement.length,
        start + replacement.length,
      );
    }, 10);
  };

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          <StickyNote className="h-4 w-4 text-primary" />
          <h2 className="text-sm font-bold tracking-tight text-foreground">
            Notes & Logs
          </h2>
          {initialNotes.length > 0 && (
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary">
              {initialNotes.length}
            </span>
          )}
        </div>
        <Dialog>
          <DialogTrigger asChild>
            <button className="text-[11px] font-bold text-primary hover:underline flex items-center gap-1">
              <Plus className="h-3 w-3" /> New Log
            </button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-3xl h-[80vh] flex flex-col p-0 overflow-hidden rounded-3xl border-none shadow-2xl">
            <DialogHeader className="p-6 pb-2">
              <DialogTitle className="flex items-center gap-2">
                <StickyNote className="h-5 w-5 text-primary" />
                New Operational Log
              </DialogTitle>
            </DialogHeader>
            <div className="flex-1 flex flex-col px-6 pb-6 space-y-4">
              <div className="flex items-center justify-between border-b border-border/40 pb-2">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => insertMarkdown("bold", "full-note-input")}
                    aria-label="Bold text"
                    className="p-1.5 hover:bg-muted rounded text-muted-foreground hover:text-foreground"
                  >
                    <Bold className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertMarkdown("italic", "full-note-input")}
                    aria-label="Italic text"
                    className="p-1.5 hover:bg-muted rounded text-muted-foreground hover:text-foreground"
                  >
                    <Italic className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertMarkdown("h2", "full-note-input")}
                    aria-label="Insert heading"
                    className="p-1.5 hover:bg-muted rounded text-muted-foreground hover:text-foreground"
                  >
                    <Type className="h-3.5 w-3.5" />
                  </button>
                  <div className="w-px h-4 bg-border/50 mx-1" />
                  <button
                    type="button"
                    onClick={() => insertMarkdown("ul", "full-note-input")}
                    aria-label="Insert bulleted list"
                    className="p-1.5 hover:bg-muted rounded text-muted-foreground hover:text-foreground"
                  >
                    <List className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertMarkdown("ol", "full-note-input")}
                    aria-label="Insert numbered list"
                    className="p-1.5 hover:bg-muted rounded text-muted-foreground hover:text-foreground"
                  >
                    <ListOrdered className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertMarkdown("quote", "full-note-input")}
                    aria-label="Insert quote"
                    className="p-1.5 hover:bg-muted rounded text-muted-foreground hover:text-foreground"
                  >
                    <Quote className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertMarkdown("link", "full-note-input")}
                    aria-label="Insert link"
                    className="p-1.5 hover:bg-muted rounded text-muted-foreground hover:text-foreground"
                  >
                    <LinkIcon className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="flex bg-muted/50 p-0.5 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setPreviewMode(false)}
                    className={cn(
                      "px-3 py-1 text-[11px] font-bold rounded-md transition-all",
                      !previewMode
                        ? "bg-background text-primary shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    Write
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode(true)}
                    className={cn(
                      "px-3 py-1 text-[11px] font-bold rounded-md transition-all",
                      previewMode
                        ? "bg-background text-primary shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    Preview
                  </button>
                </div>
              </div>
              {previewMode ? (
                <div className="flex-1 overflow-y-auto bg-muted/20 rounded-2xl p-6 border border-border/40">
                  {newContent ? (
                    <MarkdownRenderer
                      content={newContent}
                      className="prose-sm"
                    />
                  ) : (
                    <span className="text-muted-foreground italic text-sm">
                      Nothing to preview...
                    </span>
                  )}
                </div>
              ) : (
                <>
                <label htmlFor="full-note-input" className="sr-only">Operational log content</label>
                <textarea
                  id="full-note-input"
                  value={newContent}
                  onChange={(e) => setNewContent(e.target.value)}
                  placeholder="Type your notes here using Markdown..."
                  className="flex-1 w-full resize-none bg-transparent text-sm focus:outline-none leading-relaxed"
                />
                </>
              )}
            </div>
            <DialogFooter className="p-4 bg-muted/30 border-t border-border/40 flex items-center justify-between sm:justify-between">
              <span className="text-[10px] text-muted-foreground px-2">
                Supports Markdown (GitHub Flavored)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setNewContent("")}
                  className="px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-muted rounded-xl transition-all"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (await handleAdd())
                      (
                        document.querySelector(
                          '[data-slot="dialog-close"]',
                        ) as HTMLElement
                      )?.click();
                  }}
                  disabled={!newContent.trim() || submitting}
                  className="bg-primary text-primary-foreground px-6 py-2 rounded-xl text-xs font-bold shadow-lg shadow-primary/20 hover:bg-primary/90 transition-all flex items-center gap-2"
                >
                  {submitting && (
                    <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                  )}
                  Submit Entry
                </button>
              </div>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      <div className="glass-card p-4 space-y-3">
        <div className="flex items-center gap-2 mb-1">
          <button
            type="button"
            onClick={() => insertMarkdown("bold", "mini-note-input")}
            aria-label="Bold text"
            className="p-1 hover:bg-muted rounded text-muted-foreground"
          >
            <Bold className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => insertMarkdown("italic", "mini-note-input")}
            aria-label="Italic text"
            className="p-1 hover:bg-muted rounded text-muted-foreground"
          >
            <Italic className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => insertMarkdown("h2", "mini-note-input")}
            aria-label="Insert heading"
            className="p-1 hover:bg-muted rounded text-muted-foreground"
          >
            <Type className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => insertMarkdown("ul", "mini-note-input")}
            aria-label="Insert bulleted list"
            className="p-1 hover:bg-muted rounded text-muted-foreground"
          >
            <List className="h-3 w-3" />
          </button>
        </div>
        <label htmlFor="mini-note-input" className="sr-only">Operational note content</label>
        <textarea
          id="mini-note-input"
          value={newContent}
          onChange={(e) => setNewContent(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              void handleAdd();
            }
          }}
          placeholder="Add operational notes... (Markdown supported)"
          rows={3}
          className="w-full resize-none rounded-xl border border-border/60 bg-background/60 px-4 py-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary/50 focus:outline-none focus:ring-2 focus:ring-primary/20 transition-all"
        />
        <div className="flex justify-between items-center">
          <span className="text-[10px] text-muted-foreground italic ml-1">
            Ctrl+Enter to submit
          </span>
          <button
            type="button"
            onClick={() => void handleAdd()}
            disabled={submitting || !newContent.trim()}
            className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition-all hover:bg-primary/90 disabled:opacity-40"
          >
            {submitting ? (
              <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            Add Note
          </button>
        </div>
      </div>

      {sortedNotes.length === 0 ? (
        <div className="rounded-2xl border border-border/50 bg-card/30 px-6 py-10 text-center text-sm text-muted-foreground">
          No records yet.
        </div>
      ) : (
        <div className="space-y-3">
          {sortedNotes.map((note) => (
            <motion.div
              key={note.id}
              role="article"
              layout
              className={cn(
                "group overflow-hidden rounded-2xl border bg-card shadow-sm transition-all",
                note.isPinned
                  ? "border-primary/30 bg-gradient-to-br from-primary/5 to-transparent"
                  : "border-border/60 hover:border-border",
              )}
            >
              <div className="flex items-center justify-between border-b border-border/40 px-4 py-2.5">
                <div className="flex items-center gap-2.5">
                  {note.isPinned && <Pin className="h-3 w-3 text-primary" />}
                  <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-primary/60 to-primary text-[10px] font-bold text-primary-foreground uppercase">
                    {note.createdByUser.displayName.charAt(0)}
                  </div>
                  <span className="text-[10px] font-semibold text-foreground/80">
                    {note.createdByUser.displayName}
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    {formatRelativeTime(note.createdAt)}
                  </span>
                </div>
                <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                  <button
                    onClick={() => {
                      setActiveNote(note);
                      setFullScreenMode("view");
                    }}
                    className="flex h-6 w-6 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <Maximize2 className="h-3 w-3" />
                  </button>
                  <button
                    onClick={() => void handleTogglePin(note)}
                    className="flex h-6 w-6 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    {note.isPinned ? (
                      <PinOff className="h-3 w-3" />
                    ) : (
                      <Pin className="h-3 w-3" />
                    )}
                  </button>
                  <button
                    onClick={() => {
                      setEditingId(note.id);
                      setEditContent(note.content);
                    }}
                    className="flex h-6 w-6 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <PenLine className="h-3 w-3" />
                  </button>
                  <button
                    onClick={() => void handleDelete(note.id)}
                    className="flex h-6 w-6 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                    aria-label="Delete Note"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
              <div className="px-4 py-3">
                {editingId === note.id ? (
                  <div className="space-y-3">
                    <div className="flex items-center gap-1 mb-1">
                      <button
                        type="button"
                        onClick={() =>
                          insertMarkdown("bold", `edit-input-${note.id}`, true)
                        }
                        aria-label="Bold text"
                        className="p-1 hover:bg-muted rounded text-muted-foreground"
                      >
                        <Bold className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          insertMarkdown(
                            "italic",
                            `edit-input-${note.id}`,
                            true,
                          )
                        }
                        aria-label="Italic text"
                        className="p-1 hover:bg-muted rounded text-muted-foreground"
                      >
                        <Italic className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          insertMarkdown("h2", `edit-input-${note.id}`, true)
                        }
                        aria-label="Insert heading"
                        className="p-1 hover:bg-muted rounded text-muted-foreground"
                      >
                        <Type className="h-3 w-3" />
                      </button>
                    </div>
                    <textarea
                      id={`edit-input-${note.id}`}
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      rows={5}
                      autoFocus
                      className="w-full resize-none rounded-xl border border-primary/40 bg-background/80 px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        onClick={() => setEditingId(null)}
                        className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={() =>
                          void handleEditSave(note.id, editContent)
                        }
                        className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="relative overflow-hidden max-h-[200px] group/note">
                    <MarkdownRenderer
                      content={note.content}
                      className="prose-sm text-xs prose-headings:text-sm prose-headings:font-bold prose-p:my-1 prose-ul:my-0.5 prose-li:my-0.5"
                    />
                    {note.content.split("\n").length > 6 && (
                      <div className="absolute bottom-0 left-0 right-0 h-16 bg-gradient-to-t from-card to-transparent flex items-end justify-center pb-2 opacity-0 group-hover/note:opacity-100 transition-opacity">
                        <button
                          onClick={() => {
                            setActiveNote(note);
                            setFullScreenMode("view");
                          }}
                          className="text-[10px] font-bold text-primary hover:underline bg-card/80 px-3 py-1 rounded-full border border-border shadow-sm"
                        >
                          Read Full Note
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </motion.div>
          ))}
        </div>
      )}

      {/* Full Screen Note Viewer/Editor */}
      <Dialog
        open={!!fullScreenMode}
        onOpenChange={(open) => !open && setFullScreenMode(null)}
      >
        <DialogContent className="sm:max-w-4xl h-[90vh] flex flex-col p-0 overflow-hidden rounded-3xl border-none shadow-2xl">
          <DialogHeader className="p-6 pb-2">
            <DialogTitle className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground uppercase">
                  {activeNote?.createdByUser.displayName.charAt(0)}
                </div>
                <div>
                  <p className="text-sm font-bold">
                    {activeNote?.createdByUser.displayName}
                  </p>
                  <p className="text-[10px] text-muted-foreground font-medium">
                    {activeNote && formatRelativeTime(activeNote.createdAt)}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 mr-8">
                {fullScreenMode === "view" ? (
                  <button
                    onClick={() => {
                      setFullScreenMode("edit");
                      setEditContent(activeNote?.content || "");
                    }}
                    className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-bold text-foreground hover:bg-muted transition-all"
                  >
                    <PenLine className="h-3.5 w-3.5" /> Edit
                  </button>
                ) : (
                  <button
                    onClick={() => setFullScreenMode("view")}
                    className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-bold text-foreground hover:bg-muted transition-all"
                  >
                    <Eye className="h-3.5 w-3.5" /> View Mode
                  </button>
                )}
              </div>
            </DialogTitle>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto px-8 py-4">
            {fullScreenMode === "view" ? (
              <div className="prose prose-invert max-w-none">
                <MarkdownRenderer
                  content={activeNote?.content || ""}
                  className="text-base"
                />
              </div>
            ) : (
              <div className="h-full flex flex-col space-y-4">
                <div className="flex items-center gap-1 border-b border-border/40 pb-2">
                  <button
                    onClick={() =>
                      insertMarkdown("bold", "full-edit-input", true)
                    }
                    className="p-1.5 hover:bg-muted rounded text-muted-foreground"
                  >
                    <Bold className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() =>
                      insertMarkdown("italic", "full-edit-input", true)
                    }
                    className="p-1.5 hover:bg-muted rounded text-muted-foreground"
                  >
                    <Italic className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() =>
                      insertMarkdown("h2", "full-edit-input", true)
                    }
                    className="p-1.5 hover:bg-muted rounded text-muted-foreground"
                  >
                    <Type className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() =>
                      insertMarkdown("ul", "full-edit-input", true)
                    }
                    className="p-1.5 hover:bg-muted rounded text-muted-foreground"
                  >
                    <List className="h-4 w-4" />
                  </button>
                </div>
                <textarea
                  id="full-edit-input"
                  value={editContent}
                  onChange={(e) => setEditContent(e.target.value)}
                  className="flex-1 w-full resize-none bg-transparent text-base focus:outline-none leading-relaxed"
                  placeholder="Edit note content..."
                />
              </div>
            )}
          </div>

          {fullScreenMode === "edit" && (
            <DialogFooter className="p-4 bg-muted/30 border-t border-border/40">
              <div className="flex gap-2">
                <button
                  onClick={() => setFullScreenMode("view")}
                  className="px-6 py-2 text-xs font-bold text-muted-foreground hover:bg-muted rounded-xl transition-all"
                >
                  Cancel
                </button>
                <button
                  onClick={async () => {
                    if (
                      activeNote &&
                      (await handleEditSave(activeNote.id, editContent))
                    )
                      setFullScreenMode("view");
                  }}
                  className="bg-primary text-primary-foreground px-8 py-2 rounded-xl text-xs font-bold shadow-lg shadow-primary/20 hover:bg-primary/90 transition-all"
                >
                  Save Changes
                </button>
              </div>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function AssetChangelogSection({ assetId }: { assetId: string }) {
  const { data: logs = [], isLoading } = useQuery({
    queryKey: ["asset-logs", assetId],
    queryFn: async () => {
      const res = await api.get<any[]>(`/assets/${assetId}/audit-logs`);
      return res.data;
    },
  });

  return (
    <section className="space-y-4">
      <div className="flex items-center gap-2 px-1">
        <History className="h-4 w-4 text-primary" />
        <h2 className="text-sm font-bold tracking-tight text-foreground">
          Asset Audit Trail & Logs
        </h2>
        {logs.length > 0 && (
          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-bold text-primary">
            {logs.length}
          </span>
        )}
      </div>

      <div className="glass-card divide-y divide-border/40 overflow-hidden">
        {isLoading ? (
          <div className="p-8 text-center text-xs text-muted-foreground">
            Loading audit trail...
          </div>
        ) : logs.length === 0 ? (
          <div className="p-8 text-center text-xs text-muted-foreground italic">
            No audit logs recorded for this asset
          </div>
        ) : (
          <div className="max-h-[300px] overflow-y-auto divide-y divide-border/30 custom-scrollbar">
            {logs.map((log) => (
              <div
                key={log.id}
                className="p-3.5 hover:bg-muted/10 transition-colors"
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[9px] font-bold bg-primary/10 px-2 py-0.5 rounded text-primary uppercase tracking-wider">
                    {log.action.replace(/_/g, " ")}
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    {new Date(log.timestamp).toLocaleDateString()}
                  </span>
                </div>
                {log.details && (
                  <p className="text-xs text-foreground font-semibold line-clamp-2">
                    {log.details}
                  </p>
                )}
                <div className="text-[10px] text-muted-foreground mt-1">
                  By: {log.user?.displayName || "System"}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

// ─── Main Page ─────────────────────────────────────────────────────────────
export default function AssetDetailsPage() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { setHeader } = usePageHeader({ routePathname: `/dashboard/assets/${params.id}` });
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [revealedPasswords, setRevealedPasswords] = useState<
    Record<string, string>
  >({});
  const [openAccordion, setOpenAccordion] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [failedUploads, setFailedUploads] = useState<File[]>([]);
  const [uploadRequestKeys] = useState(() => new WeakMap<File, string>());
  const editRequestedRef = useRef(false);

  const handleRevealPassword = async (credId: string) => {
    if (revealed.has(credId)) {
      setRevealed((prev) => {
        const next = new Set(prev);
        next.delete(credId);
        return next;
      });
      return;
    }
    try {
      if (!revealedPasswords[credId]) {
        const res = await api.get<{ password: string }>(
          `/credentials/${credId}/reveal`,
        );
        setRevealedPasswords((prev) => ({
          ...prev,
          [credId]: res.data.password,
        }));
      }
      setRevealed((prev) => new Set(prev).add(credId));
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        "Failed to reveal password";
      toast.error(msg);
    }
  };

  const handleCopyPassword = async (credId: string) => {
    try {
      let password = revealedPasswords[credId];
      if (!password) {
        const res = await api.get<{ password: string }>(
          `/credentials/${credId}/reveal`,
        );
        password = res.data.password;
        setRevealedPasswords((prev) => ({ ...prev, [credId]: password }));
      }
      await navigator.clipboard.writeText(password);
      await api.post(`/credentials/${credId}/copy`);
      toast.success("Password copied");
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        "Failed to copy password";
      toast.error(msg);
    }
  };

  const assetId = typeof params.id === "string" ? params.id : "";
  const returnTo = searchParams?.get("returnTo");

  const assetQuery = useQuery({
    queryKey: ["asset", assetId],
    queryFn: async () => {
      const response = await api.get<Asset>(`/assets/${assetId}`);
      return response.data;
    },
    enabled: !!assetId,
    staleTime: 30000, // 30 seconds
  });
  const asset = assetQuery.data;
  const detailState = useInventoryQueryState(assetQuery, {
    hasData: asset !== undefined,
    hasRecords: asset !== undefined,
  });

  useEffect(() => {
    if (
      asset &&
      user &&
      (user.role === "ADMIN" || user.role === "EDITOR") &&
      searchParams.get("edit") === "1" &&
      !editRequestedRef.current
    ) {
      editRequestedRef.current = true;
      const timer = window.setTimeout(() => setEditOpen(true), 0);
      return () => window.clearTimeout(timer);
    }
  }, [asset, searchParams, user]);

  // Handle Header
  useEffect(() => {
    if (!asset) return;
    setHeader({
      title: asset.name,
      breadcrumbs: [
        { label: "Workspace", href: "/dashboard" },
        { label: "Assets", href: "/dashboard/assets" },
        { label: asset.name },
      ],
    });
    // Removed cleanup that was causing race conditions
  }, [asset, setHeader]);

  const accessRows = useMemo<AccessRow[]>(() => {
    if (!asset) return [];
    const groups = new Map<string, AccessRow>();
    const credentialById = new Map(
      (asset.credentials ?? []).map((credential) => [
        credential.id,
        credential,
      ]),
    );
    const explicitlyLinkedCredentialIds = new Set<string>();

    (asset.ipAllocations ?? []).forEach((ip) => {
      const nodeLabel = ip.nodeLabel?.trim() || "Primary";
      const label = ip.type?.trim() || "Primary";
      const key = `${nodeLabel.toLowerCase()}::${label.toLowerCase()}`;
      const existing = groups.get(key) ?? {
        key,
        nodeLabel,
        label,
        addresses: [],
        methods: extractMethods(ip.manageType),
        version: ip.version?.trim() || undefined,
        credentials: [],
      };
      existing.addresses.push(ip.address);

      const credentialIds = [
        ...(ip.credentialIds ?? []),
        ...(ip.credentialId ? [ip.credentialId] : []),
      ].filter((id, index, ids) => ids.indexOf(id) === index);
      credentialIds.forEach((credentialId) => {
        const credential = credentialById.get(credentialId);
        if (
          credential &&
          !existing.credentials.some((item) => item.id === credential.id)
        ) {
          existing.credentials.push(credential);
          explicitlyLinkedCredentialIds.add(credential.id);
        }
      });

      existing.methods =
        existing.methods.length > 0
          ? existing.methods
          : extractMethods(ip.manageType);
      existing.version = existing.version || ip.version?.trim() || undefined;
      groups.set(key, existing);
    });

    const unassignedCredentials = (asset.credentials ?? []).filter(
      (credential) => !explicitlyLinkedCredentialIds.has(credential.id),
    );
    if (unassignedCredentials.length) {
      groups.set("__unassigned_credentials__", {
        key: "__unassigned_credentials__",
        nodeLabel: "Unassigned",
        label: "Credential accounts",
        addresses: [],
        methods: [],
        credentials: unassignedCredentials,
      });
    }

    return Array.from(groups.values()).map((row) => ({
      ...row,
      addresses: Array.from(new Set(row.addresses)),
    }));
  }, [asset]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (accessRows.length > 0) setOpenAccordion(accessRows[0].key);
    }, 0);
    return () => clearTimeout(timer);
  }, [assetId, accessRows]);

  if (detailState.state === "loading" || !asset) {
    return (
      <InventoryQueryStateView
        state={detailState.state}
        onRetry={() => void assetQuery.refetch()}
        hasStaleData={detailState.hasStaleData}
        loadingLabel="Loading asset details…"
      >
        <span />
      </InventoryQueryStateView>
    );
  }

  const style = getAssetStyle(asset.type);
  const primaryVersion = asset.osVersion?.trim() || null;

  return (
    <InventoryQueryStateView
      state={detailState.state}
      onRetry={() => void assetQuery.refetch()}
      hasStaleData={detailState.hasStaleData}
    >
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3 }}
        className="workspace-page space-y-4 pt-1"
      >
        <div className="flex justify-between items-center">
          <button
            onClick={() => router.push(returnTo || "/dashboard/assets")}
            className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" /> Back to Assets
          </button>
        </div>

        {/* Hero Section */}
        <section className="glass-card overflow-hidden">
          <div className="relative flex flex-col gap-4 p-4 sm:p-6 lg:flex-row lg:items-center lg:justify-between">
            <div className="absolute inset-0 bg-[url('/noise.svg')] opacity-[0.03] mix-blend-overlay pointer-events-none"></div>
            <div className="relative z-10 flex min-w-0 items-start gap-4">
              <div
                className={cn(
                  "flex h-14 w-14 shrink-0 items-center justify-center rounded-xl text-white shadow-xl",
                  style.bg,
                )}
              >
                {style.icon}
              </div>
              <div className="space-y-2 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-2xl font-bold tracking-tight text-foreground">
                      Asset identity
                    </h2>
                    <RecordStatusBadge value={asset.status} />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-muted-foreground min-w-0">
                  <span className="font-semibold text-foreground/80 truncate">
                    {asset.brandModel || "Generic Hardware"}
                  </span>
                  {asset.rack && (
                    <span className="flex items-center gap-1.5">
                      <Waypoints className="h-3.5 w-3.5" /> {asset.rack}
                    </span>
                  )}
                  {asset.location && (
                    <span className="flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5" /> {asset.location}
                    </span>
                  )}
                  {asset.sn && (
                    <span className="flex items-center gap-1.5 font-mono text-[11px]">
                      <Hash className="h-3.5 w-3.5" /> {asset.sn}
                    </span>
                  )}
                </div>
              </div>
            </div>
            <div className="relative z-10 flex shrink-0 flex-wrap items-center gap-2 lg:justify-end">
              {user &&
                (user.role === "ADMIN" || user.role === "EDITOR") &&
                asset.status !== "ARCHIVED" && (
                  <button
                    type="button"
                    className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
                    onClick={() => setEditOpen(true)}
                  >
                    <PenLine className="h-3.5 w-3.5" />
                    Edit Asset
                  </button>
                )}
              <div className="flex min-w-[72px] flex-col items-center justify-center rounded-lg border border-border/50 bg-background/50 px-3 py-1.5">
                <span className="text-[10px] font-bold uppercase text-muted-foreground">
                  Interfaces
                </span>
                <span className="text-lg font-bold text-primary">
                  {accessRows.length}
                </span>
              </div>
              <div className="flex min-w-[72px] flex-col items-center justify-center rounded-lg border border-border/50 bg-background/50 px-3 py-1.5">
                <span className="text-[10px] font-bold uppercase text-muted-foreground">
                  Accounts
                </span>
                <span className="text-lg font-bold text-warning">
                  {asset.credentials?.length ?? 0}
                </span>
              </div>
              <div className="flex min-w-[72px] flex-col items-center justify-center rounded-lg border border-border/50 bg-background/50 px-3 py-1.5">
                <span className="text-[10px] font-bold uppercase text-muted-foreground">
                  Notes
                </span>
                <span className="text-lg font-bold text-low">
                  {asset.notes?.length ?? 0}
                </span>
              </div>
            </div>
          </div>
        </section>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
          <div className="space-y-4">
            {/* Hardware Specs & Governance */}
            <section className="grid gap-3 md:grid-cols-2">
              {/* Metadata (Spec) */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2 px-1">
                  <LaptopMinimal className="h-4 w-4 text-primary" />
                  <h2 className="text-sm font-bold tracking-tight text-foreground">
                    Specifications
                  </h2>
                </div>
                <div className="glass-card h-full overflow-hidden">
                  <div className="divide-y divide-border/40">
                    {HARDWARE_SPEC_GROUPS.map((group) => {
                      const summary = getHardwareSpecSummary(
                        asset.customMetadata,
                        group,
                      );
                      return (
                        <div
                          key={group.key}
                          className="flex min-h-8 items-center justify-between gap-3 px-2.5 py-1.5 transition-colors hover:bg-muted/30"
                        >
                          <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide text-muted-foreground">
                            {group.label}
                          </span>
                          <span
                            className="max-w-[72%] truncate text-right text-[11px] font-semibold text-foreground"
                            title={summary}
                          >
                            {summary}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Asset Properties */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2 px-1">
                  <Info className="h-4 w-4 text-primary" />
                  <h2 className="text-sm font-bold tracking-tight text-foreground">
                    Asset Properties
                  </h2>
                </div>
                <div className="glass-card h-full divide-y divide-border/40 overflow-hidden">
                  <div className="flex min-h-8 items-center justify-between gap-3 px-2.5 py-1.5 transition-colors hover:bg-muted/30">
                    <span className="text-[10px] font-bold uppercase text-muted-foreground">
                      Type
                    </span>
                    <span className="max-w-[68%] truncate text-right text-[11px] font-semibold text-foreground">
                      {getAssetTypeLabel(asset.type)}
                    </span>
                  </div>
                  <div className="flex min-h-8 items-center justify-between gap-3 px-2.5 py-1.5 transition-colors hover:bg-muted/30">
                    <span className="text-[10px] font-bold uppercase text-muted-foreground">
                      Asset ID
                    </span>
                    <span className="max-w-[68%] truncate text-right text-[11px] font-semibold text-foreground">
                      {asset.assetId || "--"}
                    </span>
                  </div>
                  <div className="flex min-h-8 items-center justify-between gap-3 px-2.5 py-1.5 transition-colors hover:bg-muted/30">
                    <span className="text-[10px] font-bold uppercase text-muted-foreground">
                      OS / Firmware Version
                    </span>
                    <span
                      className="max-w-[68%] truncate text-right font-mono text-[11px] font-semibold text-foreground"
                      title={primaryVersion || undefined}
                    >
                      {primaryVersion || "Unknown"}
                    </span>
                  </div>
                  <div className="flex min-h-8 items-center justify-between gap-3 px-2.5 py-1.5 transition-colors hover:bg-muted/30">
                    <span className="text-[10px] font-bold uppercase text-muted-foreground">
                      Brand / Model
                    </span>
                    <span className="max-w-[68%] truncate text-right text-[11px] font-semibold text-foreground">
                      {asset.brandModel || "--"}
                    </span>
                  </div>
                  <div className="flex min-h-8 items-center justify-between gap-3 px-2.5 py-1.5 transition-colors hover:bg-muted/30">
                    <span className="text-[10px] font-bold uppercase text-muted-foreground">
                      Serial Number
                    </span>
                    <span className="max-w-[68%] truncate text-right text-[11px] font-semibold text-foreground">
                      {asset.sn || "--"}
                    </span>
                  </div>
                  <div className="flex min-h-8 items-center justify-between gap-3 px-2.5 py-1.5 transition-colors hover:bg-muted/30">
                    <span className="text-[10px] font-bold uppercase text-muted-foreground">
                      Location
                    </span>
                    <span className="max-w-[68%] truncate text-right text-[11px] font-semibold text-foreground">
                      {asset.location || "--"}
                    </span>
                  </div>
                  <div className="flex min-h-8 items-center justify-between gap-3 px-2.5 py-1.5 transition-colors hover:bg-muted/30">
                    <span className="text-[10px] font-bold uppercase text-muted-foreground">
                      Rack
                    </span>
                    <span className="max-w-[68%] truncate text-right text-[11px] font-semibold text-foreground">
                      {asset.rack || "--"}
                    </span>
                  </div>
                  <div className="flex min-h-8 items-center justify-between gap-3 px-2.5 py-1.5 transition-colors hover:bg-muted/30">
                    <span className="text-[10px] font-bold uppercase text-muted-foreground">
                      Purchase Date
                    </span>
                    <span className="max-w-[68%] truncate text-right text-[11px] font-semibold text-foreground">
                      {asset.purchaseDate
                        ? new Date(asset.purchaseDate).toLocaleDateString()
                        : "--"}
                    </span>
                  </div>
                  <div className="flex min-h-8 items-center justify-between gap-3 px-2.5 py-1.5 transition-colors hover:bg-muted/30">
                    <span className="text-[10px] font-bold uppercase text-muted-foreground">
                      Warranty Exp.
                    </span>
                    <span className="max-w-[68%] truncate text-right text-[11px] font-semibold text-foreground">
                      {asset.warrantyExpiration
                        ? new Date(
                            asset.warrantyExpiration,
                          ).toLocaleDateString()
                        : "Unknown"}
                    </span>
                  </div>
                  <div className="flex min-h-8 items-center justify-between gap-3 px-2.5 py-1.5 transition-colors hover:bg-muted/30">
                    <span className="text-[10px] font-bold uppercase text-muted-foreground">
                      Dependencies
                    </span>
                    <span
                      className="max-w-[68%] truncate text-right text-[11px] font-semibold text-foreground"
                      title={asset.dependencies || undefined}
                    >
                      {asset.dependencies || "Unknown"}
                    </span>
                  </div>
                </div>

                <div className="mt-3 flex items-center gap-2 px-1">
                  <User className="h-4 w-4 text-primary" />
                  <h2 className="text-sm font-bold tracking-tight text-foreground">
                    Governance Context
                  </h2>
                </div>
                <div className="glass-card divide-y divide-border/40 overflow-hidden">
                  <div className="flex min-h-8 items-center justify-between gap-3 px-2.5 py-1.5 transition-colors hover:bg-muted/30">
                    <span className="text-[10px] font-bold uppercase text-muted-foreground">
                      Owner
                    </span>
                    <span className="max-w-[68%] truncate text-right text-[11px] font-semibold text-foreground">
                      {asset.owner || "--"}
                    </span>
                  </div>
                  <div className="flex min-h-8 items-center justify-between gap-3 px-2.5 py-1.5 transition-colors hover:bg-muted/30">
                    <span className="text-[10px] font-bold uppercase text-muted-foreground">
                      Department
                    </span>
                    <span className="max-w-[68%] truncate text-right text-[11px] font-semibold text-foreground">
                      {asset.department || "--"}
                    </span>
                  </div>
                  <div className="flex min-h-8 items-center justify-between gap-3 px-2.5 py-1.5 transition-colors hover:bg-muted/30">
                    <span className="text-[10px] font-bold uppercase text-muted-foreground">
                      Responsible Party
                    </span>
                    <span className="max-w-[68%] truncate text-right text-[11px] font-semibold text-foreground">
                      {asset.responsibleParty || "--"}
                    </span>
                  </div>
                  <div className="flex min-h-8 items-center justify-between gap-3 px-2.5 py-1.5 transition-colors hover:bg-muted/30">
                    <span className="text-[10px] font-bold uppercase text-muted-foreground">
                      Vendor
                    </span>
                    <span className="max-w-[68%] truncate text-right text-[11px] font-semibold text-foreground">
                      {asset.vendor || "--"}
                    </span>
                  </div>
                </div>
              </div>
            </section>

            {/* Access & Credentials Section */}
            <section className="space-y-3">
              <div className="flex items-center gap-2 px-1">
                <Globe className="h-4 w-4 text-primary" />
                <h2 className="text-sm font-bold tracking-tight text-foreground">
                  Access Interfaces & Credentials
                </h2>
              </div>

              <div className="space-y-3">
                {accessRows.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-border/60 bg-muted/20 px-6 py-12 text-center text-sm text-muted-foreground">
                    No access methods configured for this asset
                  </div>
                ) : (
                  accessRows.map((row) => (
                    <div
                      key={row.key}
                      className={cn(
                        "group overflow-hidden rounded-xl border transition-all duration-300",
                        openAccordion === row.key
                          ? "border-primary/40 bg-card shadow-lg ring-1 ring-primary/10"
                          : "border-border/60 bg-card/50 hover:border-primary/20 hover:bg-card",
                      )}
                    >
                      <button
                        onClick={() =>
                          setOpenAccordion(
                            openAccordion === row.key ? null : row.key,
                          )
                        }
                        aria-expanded={openAccordion === row.key}
                        className="flex w-full items-center justify-between gap-3 p-3 text-left sm:p-4"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <div
                            className={cn(
                              "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors",
                              openAccordion === row.key
                                ? "bg-primary text-primary-foreground shadow-md"
                                : "bg-muted text-muted-foreground group-hover:bg-primary/10 group-hover:text-primary",
                            )}
                          >
                            <Globe className="h-5 w-5" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                                {row.nodeLabel}
                              </span>
                              <Badge
                                variant="outline"
                                className="text-[10px] h-4.5 px-1.5 font-bold uppercase tracking-tight"
                              >
                                {row.label}
                              </Badge>
                            </div>
                            <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-2">
                              <span className="truncate text-sm font-bold text-foreground">
                                {row.addresses[0] || "No IP"}
                              </span>
                              {row.addresses.length > 1 && (
                                <Badge
                                  variant="secondary"
                                  className="h-4.5 px-1 text-[9px]"
                                >
                                  +{row.addresses.length - 1}
                                </Badge>
                              )}
                              {row.version && (
                                <Badge
                                  variant="outline"
                                  className="max-w-full truncate border-primary/20 bg-primary/5 text-[9px] font-semibold text-primary sm:max-w-48"
                                  title={row.version}
                                >
                                  Version {row.version}
                                </Badge>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <div className="hidden sm:flex items-center gap-1.5">
                            {row.methods.map((m) => (
                              <Badge
                                key={m}
                                variant="secondary"
                                className="bg-muted/50 text-[10px] font-bold uppercase"
                              >
                                {m}
                              </Badge>
                            ))}
                          </div>
                          <ChevronDown
                            className={cn(
                              "h-4 w-4 text-muted-foreground transition-transform duration-300",
                              openAccordion === row.key && "rotate-180",
                            )}
                          />
                        </div>
                      </button>

                      <AnimatePresence>
                        {openAccordion === row.key && (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: "auto", opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.3, ease: "easeInOut" }}
                          >
                            <div className="space-y-3 border-t border-border/40 bg-muted/10 p-3 pt-2 sm:p-4 sm:pt-2">
                              <div className="grid gap-3 sm:grid-cols-2">
                                {/* IPs List */}
                                <div className="space-y-2">
                                  <h4 className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground px-1">
                                    Network Addresses
                                  </h4>
                                  <div className="space-y-1">
                                    {row.addresses.map((addr) => (
                                      <div
                                        key={addr}
                                        className="flex items-center justify-between rounded-lg bg-background/60 p-2 border border-border/40 group/item"
                                      >
                                        <span className="font-mono text-xs text-foreground/80">
                                          {addr}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            navigator.clipboard.writeText(addr);
                                            toast.success(
                                              "Copied to clipboard",
                                            );
                                          }}
                                          aria-label={`Copy network address ${addr}`}
                                          title={`Copy ${addr}`}
                                          className="p-1 rounded hover:bg-muted opacity-0 group-hover/item:opacity-100 transition-opacity"
                                        >
                                          <Copy className="h-3 w-3" />
                                        </button>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                                {/* Credentials List */}
                                <div className="space-y-2">
                                  <h4 className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground px-1">
                                    Linked Credentials
                                  </h4>
                                  <div className="space-y-1">
                                    {row.credentials.length === 0 ? (
                                      <div className="p-3 text-[11px] text-muted-foreground italic bg-background/30 rounded-lg border border-dashed border-border/50">
                                        No credentials linked to this interface
                                      </div>
                                    ) : (
                                      row.credentials.map((cred) => (
                                        <div
                                          key={cred.id}
                                          className="rounded-lg bg-background/60 p-2 border border-border/40 space-y-2 group/cred"
                                        >
                                          <div className="flex items-center justify-between">
                                            <div className="flex items-center gap-2">
                                              <Shield className="h-3 w-3 text-primary opacity-60" />
                                              <span className="text-xs font-bold text-foreground">
                                                {cred.username}
                                              </span>
                                            </div>
                                            <Badge
                                              variant="outline"
                                              className="text-[9px] h-4 uppercase"
                                            >
                                              {cred.type}
                                            </Badge>
                                          </div>
                                          <div className="flex items-center gap-2">
                                            <div className="flex-1 flex items-center justify-between px-2 py-1 bg-muted/50 rounded border border-border/40 min-h-[28px]">
                                              <span className="font-mono text-xs text-muted-foreground tracking-widest">
                                                {revealed.has(cred.id)
                                                  ? revealedPasswords[
                                                      cred.id
                                                    ] || "••••••••"
                                                  : "••••••••"}
                                              </span>
                                              <button
                                                onClick={() =>
                                                  handleRevealPassword(cred.id)
                                                }
                                                aria-label={`Reveal password for ${cred.username}`}
                                                className="p-1 rounded hover:bg-background transition-colors"
                                              >
                                                {revealed.has(cred.id) ? (
                                                  <EyeOff className="h-3 w-3" />
                                                ) : (
                                                  <Eye className="h-3 w-3" />
                                                )}
                                              </button>
                                            </div>
                                            <button
                                              onClick={() =>
                                                handleCopyPassword(cred.id)
                                              }
                                              aria-label={`Copy password for ${cred.username}`}
                                              className="h-7 w-7 flex items-center justify-center rounded-lg bg-background border border-border/60 hover:bg-muted transition-colors"
                                            >
                                              <Copy className="h-3 w-3" />
                                            </button>
                                          </div>
                                        </div>
                                      ))
                                    )}
                                  </div>
                                </div>
                              </div>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  ))
                )}
              </div>
            </section>

            {asset.componentLinks && asset.componentLinks.length > 0 && (
              <section className="space-y-3">
                <div className="flex items-center gap-2 px-1">
                  <Boxes className="h-4 w-4 text-primary" />
                  <h2 className="text-sm font-bold tracking-tight text-foreground">
                    Application Relationships
                  </h2>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  {[...asset.componentLinks]
                    .sort((left, right) =>
                      left.relationType === right.relationType
                        ? left.component.environment.application.name.localeCompare(
                            right.component.environment.application.name,
                          )
                        : left.relationType === "PRIMARY"
                          ? -1
                          : 1,
                    )
                    .map((link) => {
                      const environment = link.component.environment;
                      const application = environment.application;
                      const isPrimary = link.relationType === "PRIMARY";
                      return (
                        <button
                          key={link.componentId}
                          type="button"
                          onClick={() =>
                            router.push(
                              `/dashboard/applications/${application.id}`,
                            )
                          }
                          className={cn(
                            "glass-card flex w-full items-start gap-3 p-4 text-left transition-all hover:border-primary/40 hover:shadow-md",
                            isPrimary && "border-primary/30 bg-primary/[0.03]",
                          )}
                        >
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                            <Boxes className="h-4 w-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate text-sm font-bold text-foreground">
                                {application.name}
                              </span>
                              <Badge
                                variant={isPrimary ? "default" : "outline"}
                              >
                                {isPrimary ? "Primary" : "Shared"}
                              </Badge>
                            </div>
                            <p className="mt-1 truncate text-xs text-muted-foreground">
                              {environment.name} · {link.component.name}
                            </p>
                            {(application.technicalOwner ||
                              application.businessUnit) && (
                              <p className="mt-2 truncate text-[11px] text-muted-foreground">
                                {[
                                  application.technicalOwner,
                                  application.businessUnit,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                            )}
                            {link.responsibleParty && (
                              <p className="mt-1 truncate text-[11px] text-muted-foreground">
                                Responsible: {link.responsibleParty}
                              </p>
                            )}
                          </div>
                          <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
                        </button>
                      );
                    })}
                </div>
              </section>
            )}

            {/* Relations Section */}
            {!!(asset._count?.hostedDatabases ?? asset.hostedDatabases?.length) && (
              <section className="space-y-4">
                <div className="flex items-center gap-2 px-1">
                  <Database className="h-4 w-4 text-primary" />
                  <h2 className="text-sm font-bold tracking-tight text-foreground">
                    Hosted Databases ({asset._count?.hostedDatabases ?? asset.hostedDatabases?.length})
                  </h2>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  {(asset.hostedDatabases ?? []).map((database) => (
                    <Link
                      key={database.id}
                      href={`/dashboard/databases/${database.id}`}
                      className="glass-card flex items-center justify-between gap-3 p-4 transition hover:border-primary/40"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold">{database.name}</div>
                        <div className="mt-1 text-xs text-muted-foreground">
                          {database.engine} · {database.environment ?? "Environment unknown"}
                        </div>
                      </div>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {getDatabaseStatusLabel(database.status)}
                      </span>
                    </Link>
                  ))}
                </div>
                {(asset._count?.hostedDatabases ?? 0) > (asset.hostedDatabases?.length ?? 0) && (
                  <Link
                    href={`/dashboard/databases?hostAssetId=${encodeURIComponent(asset.id)}&hostLabel=${encodeURIComponent(asset.name)}`}
                    className="inline-flex min-h-10 items-center text-sm font-semibold text-primary underline-offset-4 hover:underline"
                  >
                    View all {asset._count?.hostedDatabases} hosted databases
                  </Link>
                )}
              </section>
            )}

            {(asset.parent ||
              (asset.children && asset.children.length > 0)) && (
              <section className="space-y-4">
                <div className="flex items-center gap-2 px-1">
                  <FolderTree className="h-4 w-4 text-primary" />
                  <h2 className="text-sm font-bold tracking-tight text-foreground">
                    Hierarchy & Relations
                  </h2>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  {/* Parent */}
                  {asset.parent && (
                    <div className="glass-card p-4 space-y-3">
                      <h4 className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                        Parent Asset
                      </h4>
                      <button
                        onClick={() =>
                          router.push(`/dashboard/assets/${asset.parent?.id}`)
                        }
                        className="flex w-full items-center gap-3 rounded-xl border border-border/60 bg-background/50 p-3 text-left transition-all hover:border-primary/40 hover:bg-background hover:shadow-sm group"
                      >
                        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary group-hover:bg-primary group-hover:text-primary-foreground transition-colors">
                          <Building2 className="h-4.5 w-4.5" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-foreground">
                            {asset.parent.name}
                          </div>
                          <div className="text-[10px] uppercase font-bold text-muted-foreground opacity-70">
                            {getAssetTypeLabel(asset.parent.type)}
                          </div>
                        </div>
                      </button>
                    </div>
                  )}
                  {/* Children */}
                  {asset.children && asset.children.length > 0 && (
                    <div className="glass-card p-4 space-y-3">
                      <h4 className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                        Child Assets ({asset.children.length})
                      </h4>
                      <div className="max-h-[200px] overflow-y-auto space-y-2 pr-1 custom-scrollbar">
                        {asset.children.map((child) => (
                          <button
                            key={child.id}
                            onClick={() =>
                              router.push(`/dashboard/assets/${child.id}`)
                            }
                            className="flex w-full items-center gap-3 rounded-lg border border-border/40 bg-background/30 p-2 text-left transition-all hover:border-primary/30 hover:bg-background group"
                          >
                            <div className="flex h-7 w-7 items-center justify-center rounded bg-muted text-muted-foreground group-hover:bg-primary/5 group-hover:text-primary">
                              <ChevronRight className="h-3.5 w-3.5" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-foreground truncate">
                                {child.name}
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </section>
            )}

            <InventoryDocuments documents={asset.documentLinks} />

            {/* Attachments Section */}
            <AttachmentsSection
              assetId={assetId}
              initialAttachments={asset.attachments ?? []}
              failedUploads={failedUploads}
              setFailedUploads={setFailedUploads}
              uploadRequestKeys={uploadRequestKeys}
            />
          </div>

          {/* Sidebar Components (Notes, Timeline) */}
          <div className="space-y-4">
            <NotesSection assetId={assetId} initialNotes={asset.notes ?? []} />
            <AssetChangelogSection assetId={assetId} />
          </div>
        </div>
      </motion.div>
      {editOpen && <AssetFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        assetToEdit={asset}
        onSuccess={() => {
          setEditOpen(false);
          void queryClient.invalidateQueries({ queryKey: ["asset", assetId] });
          void assetQuery.refetch();
        }}
      />}
    </InventoryQueryStateView>
  );
}
