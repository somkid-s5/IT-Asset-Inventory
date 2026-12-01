import api from "./api";

export interface KBDocument {
  id: string;
  title: string;
  content: string;
  categoryId: string;
  category: { id: string; name: string; icon?: string };
  authorId: string;
  author: { displayName: string; avatarSeed: string };
  viewCount: number;
  createdAt: string;
  updatedAt: string;
  applicationLinks?: Array<{ application: { id: string; name: string } }>;
  assetLinks?: Array<{
    asset: { id: string; name: string; assetId?: string | null };
  }>;
  vmLinks?: Array<{
    vm: { id: string; systemName: string; primaryIp?: string | null };
  }>;
  databaseLinks?: Array<{
    database: { id: string; name: string; engine?: string | null };
  }>;
}

export interface PublicKBDocument {
  id: string;
  title: string;
  content: string;
  categoryId: string;
  category: { id: string; name: string; icon?: string };
  author: { displayName: string };
  createdAt: string;
  updatedAt: string;
}

export interface KBCategory {
  id: string;
  name: string;
  icon?: string;
  documents?: KBDocument[];
  _count?: { documents: number };
  totalDocuments?: number;
  totalViews?: number;
  pagination?: { page: number; limit: number; total: number; totalPages: number };
}

export const kbService = {
  getCategories: async () => {
    const res = await api.get<KBCategory[]>("/knowledge-base/categories");
    return res.data;
  },
  initializeCategories: async () => {
    const res = await api.post("/knowledge-base/categories/initialize");
    return res.data;
  },
  createCategory: async (data: { name: string; icon?: string }) => {
    const res = await api.post<KBCategory>("/knowledge-base/categories", data);
    return res.data;
  },
  getCategory: async (
    id: string,
    params?: { page?: number; limit?: number; q?: string; sortBy?: string },
  ) => {
    const res = await api.get<KBCategory>(`/knowledge-base/categories/${id}`, {
      params,
    });
    return res.data;
  },
  getDocuments: async (categoryId?: string) => {
    const res = await api.get<{ data: KBDocument[]; total: number; page: number; limit: number; totalPages: number }>(
      "/knowledge-base/documents",
      { params: { categoryId, page: 1, limit: 50 } },
    );
    return res.data;
  },
  getRecentDocuments: async (limit: number = 5) => {
    const res = await api.get<KBDocument[]>(
      "/knowledge-base/recent/documents",
      {
        params: { limit },
      },
    );
    return res.data;
  },
  searchDocuments: async (q: string, limit: number = 50) => {
    const res = await api.get<KBDocument[]>(
      "/knowledge-base/search/documents",
      { params: { q, limit } },
    );
    return res.data;
  },
  getDocument: async (id: string) => {
    const res = await api.get<KBDocument>(`/knowledge-base/documents/${id}`);
    return res.data;
  },
  getPublicDocument: async (id: string) => {
    const res = await api.get<PublicKBDocument>(
      `/knowledge-base/public/documents/${id}`,
    );
    return res.data;
  },
  deleteCategory: async (id: string) => {
    const res = await api.delete(`/knowledge-base/categories/${id}`);
    return res.data;
  },
  createDocument: async (data: {
    title: string;
    content: string;
    categoryId: string;
    applicationIds?: string[];
    assetIds?: string[];
    vmIds?: string[];
    databaseIds?: string[];
  }) => {
    const res = await api.post<KBDocument>("/knowledge-base/documents", data);
    return res.data;
  },
  updateDocument: async (
    id: string,
    data: {
      title: string;
      content: string;
      categoryId: string;
      applicationIds?: string[];
      assetIds?: string[];
      vmIds?: string[];
      databaseIds?: string[];
    },
  ) => {
    const res = await api.patch<KBDocument>(
      `/knowledge-base/documents/${id}`,
      data,
    );
    return res.data;
  },
  deleteDocument: async (id: string) => {
    const res = await api.delete(`/knowledge-base/documents/${id}`);
    return res.data;
  },
  uploadImage: async (file: File) => {
    const formData = new FormData();
    formData.append("image", file);
    const res = await api.post<{ url: string }>(
      "/knowledge-base/upload",
      formData,
      {
        headers: { "Content-Type": "multipart/form-data" },
      },
    );

    const relativeUrl = res.data.url;
    if (/^https?:\/\//i.test(relativeUrl)) {
      return relativeUrl;
    }

    const baseUrl = api.defaults.baseURL?.replace(/\/$/, "");
    if (!baseUrl) return relativeUrl;

    // The backend returns an /api/... path while Axios already has /api in
    // its base URL. Avoid producing /api/api/... in the editor markdown.
    const path =
      baseUrl.endsWith("/api") && relativeUrl.startsWith("/api/")
        ? relativeUrl.slice("/api".length)
        : relativeUrl.startsWith("/")
          ? relativeUrl
          : `/${relativeUrl}`;
    return `${baseUrl}${path}`;
  },
};
