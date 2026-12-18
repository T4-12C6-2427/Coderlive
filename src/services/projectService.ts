import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { Project, ProjectFile, ProjectFileIndexItem, VfsNode } from '../types';
import { migrateProjectCode } from '../lib/codeCompiler';
import { formatPublicEmailOrUsername } from '../lib/usernameAuth';
import { sanitizeVfsNodesMap } from '../lib/vfsUtils';
import {
  deleteAllGuestProjectFiles,
  deleteGuestProjectFile,
  loadGuestProjectFiles,
  saveGuestProjectFile,
} from '../lib/guestProjectFilesDb';

const GUEST_PROJECTS_KEY = 'coderlive_guest_projects_v1';
const MAX_PERSONAL_VFS_JSON_BYTES = 850_000;

/**
 * Lấy danh sách dự án của người dùng khách (Guest) từ localStorage
 */
export function getGuestProjects(): Project[] {
  try {
    const raw = localStorage.getItem(GUEST_PROJECTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map((p) => ({
        ...p,
        description: p.description || '',
        languages: p.languages && Array.isArray(p.languages) && p.languages.length > 0 ? p.languages : ['html', 'css', 'js'],
        vfsNodes: sanitizeVfsNodesMap(p.vfsNodes),
      }));
    }
    return [];
  } catch {
    return [];
  }
}

/**
 * Lưu danh sách dự án của người dùng khách (Guest) vào localStorage
 */
export function saveGuestProjects(projects: Project[]): void {
  try {
    localStorage.setItem(GUEST_PROJECTS_KEY, JSON.stringify(projects));
  } catch (err) {
    console.error('Lỗi khi lưu dự án khách vào localStorage:', err);
  }
}

/**
 * Sinh ID ngẫu nhiên hợp lệ cho dự án (chữ cái, số, gạch nối)
 */
export function generateProjectId(): string {
  return 'proj_' + Math.random().toString(36).substring(2, 10) + Date.now().toString(36);
}

/**
 * Lấy danh sách tất cả dự án của người dùng từ Firestore (hoặc localStorage nếu là khách)
 */
export async function getUserProjects(userId: string): Promise<Project[]> {
  if (!userId || userId === 'guest') {
    return getGuestProjects();
  }

  if (!db) return [];
  const colPath = `users/${userId}/projects`;

  try {
    const colRef = collection(db, 'users', userId, 'projects');
    const q = query(colRef);
    const snapshot = await getDocs(q);

    const projects: Project[] = [];
    snapshot.forEach((d) => {
      const data = d.data();
      const migrated = migrateProjectCode(data);

      const sanitizedVfs = sanitizeVfsNodesMap(data.vfsNodes);
      projects.push({
        id: data.id || d.id,
        userId: data.userId || userId,
        title: data.title || 'Dự án không tên',
        description: data.description || '',
        languages: data.languages && Array.isArray(data.languages) && data.languages.length > 0 ? data.languages : ['html', 'css', 'js'],
        htmlCode: migrated.htmlCode,
        cssCode: migrated.cssCode,
        jsCode: migrated.jsCode,
        ...(typeof data.entry === 'string' ? { entry: data.entry } : {}),
        ...(typeof data.autoLink === 'boolean' ? { autoLink: data.autoLink } : {}),
        ...(typeof data.filesInSubcollection === 'boolean' ? { filesInSubcollection: data.filesInSubcollection } : {}),
        ...(Array.isArray(data.fileIndex) ? { fileIndex: data.fileIndex as ProjectFileIndexItem[] } : {}),
        ...(sanitizedVfs ? { vfsNodes: sanitizedVfs } : {}),
        isShared: !!data.isShared,
        sharedAt: data.sharedAt || undefined,
        authorEmail: formatPublicEmailOrUsername(data.authorEmail) || undefined,
        createdAt: data.createdAt || new Date().toISOString(),
        updatedAt: data.updatedAt || new Date().toISOString(),
      });
    });

    // Sắp xếp theo updatedAt giảm dần (mới nhất lên đầu)
    projects.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

    return projects;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colPath);
  }
}

/**
 * Lấy một dự án cụ thể theo ID
 */
export async function getProject(userId: string, projectId: string): Promise<Project | null> {
  if (!userId || userId === 'guest') {
    const list = getGuestProjects();
    return list.find((p) => p.id === projectId) || null;
  }

  if (!db) return null;
  const docPath = `users/${userId}/projects/${projectId}`;

  try {
    const docRef = doc(db, 'users', userId, 'projects', projectId);
    const snapshot = await getDoc(docRef);

    if (!snapshot.exists()) {
      return null;
    }

    const data = snapshot.data();
    const migrated = migrateProjectCode(data);

    const sanitizedVfs = sanitizeVfsNodesMap(data.vfsNodes);
    return {
      id: data.id || snapshot.id,
      userId: data.userId || userId,
      title: data.title || 'Dự án không tên',
      description: data.description || '',
      languages: data.languages && Array.isArray(data.languages) && data.languages.length > 0 ? data.languages : ['html', 'css', 'js'],
      htmlCode: migrated.htmlCode,
      cssCode: migrated.cssCode,
      jsCode: migrated.jsCode,
      ...(typeof data.entry === 'string' ? { entry: data.entry } : {}),
      ...(typeof data.autoLink === 'boolean' ? { autoLink: data.autoLink } : {}),
      ...(typeof data.filesInSubcollection === 'boolean' ? { filesInSubcollection: data.filesInSubcollection } : {}),
      ...(Array.isArray(data.fileIndex) ? { fileIndex: data.fileIndex as ProjectFileIndexItem[] } : {}),
      ...(sanitizedVfs ? { vfsNodes: sanitizedVfs } : {}),
      isShared: !!data.isShared,
      sharedAt: data.sharedAt || undefined,
      authorEmail: formatPublicEmailOrUsername(data.authorEmail) || undefined,
      createdAt: data.createdAt || new Date().toISOString(),
      updatedAt: data.updatedAt || new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, docPath);
  }
}

/**
 * Lấy dự án công khai được chia sẻ (được phép đọc nếu isShared == true)
 */
export async function getSharedProject(userId: string, projectId: string): Promise<Project | null> {
  if (!db) return null;
  const docPath = `users/${userId}/projects/${projectId}`;

  try {
    const docRef = doc(db, 'users', userId, 'projects', projectId);
    const snapshot = await getDoc(docRef);

    if (!snapshot.exists()) {
      return null;
    }

    const data = snapshot.data();
    // Kiểm tra dự án có đang được chia sẻ không
    if (!data.isShared) {
      return null;
    }

    const migrated = migrateProjectCode(data);

    const sanitizedVfs = sanitizeVfsNodesMap(data.vfsNodes);
    return {
      id: data.id || snapshot.id,
      userId: data.userId || userId,
      title: data.title || 'Dự án chia sẻ',
      description: data.description || '',
      languages: data.languages && Array.isArray(data.languages) && data.languages.length > 0 ? data.languages : ['html', 'css', 'js'],
      htmlCode: migrated.htmlCode,
      cssCode: migrated.cssCode,
      jsCode: migrated.jsCode,
      ...(typeof data.entry === 'string' ? { entry: data.entry } : {}),
      ...(typeof data.autoLink === 'boolean' ? { autoLink: data.autoLink } : {}),
      ...(typeof data.filesInSubcollection === 'boolean' ? { filesInSubcollection: data.filesInSubcollection } : {}),
      ...(Array.isArray(data.fileIndex) ? { fileIndex: data.fileIndex as ProjectFileIndexItem[] } : {}),
      ...(sanitizedVfs ? { vfsNodes: sanitizedVfs } : {}),
      isShared: true,
      sharedAt: data.sharedAt || undefined,
      authorEmail: formatPublicEmailOrUsername(data.authorEmail) || undefined,
      createdAt: data.createdAt || new Date().toISOString(),
      updatedAt: data.updatedAt || new Date().toISOString(),
    };
  } catch (error) {
    console.warn('Không thể tải dự án chia sẻ:', error);
    return null;
  }
}

/**
 * Tạo mới hoặc lưu đè dự án lên Cloud Firestore (hoặc localStorage cho khách)
 */
export async function saveProject(
  userId: string,
  projectData: {
    id?: string;
    title: string;
    description?: string;
    languages?: ('html' | 'css' | 'js')[];
    htmlCode: string;
    cssCode?: string;
    jsCode?: string;
    entry?: string;
    autoLink?: boolean;
    filesInSubcollection?: boolean;
    fileIndex?: ProjectFileIndexItem[];
    vfsNodes?: Record<string, VfsNode>;
    isShared?: boolean;
    authorEmail?: string;
  }
): Promise<Project> {
  const projectId = projectData.id || generateProjectId();
  const now = new Date().toISOString();
  const sanitizedVfs = sanitizeVfsNodesMap(projectData.vfsNodes);

  const project: Project = {
    id: projectId,
    userId: userId || 'guest',
    title: projectData.title.trim() || 'Dự án mới',
    description: projectData.description !== undefined ? projectData.description.trim() : '',
    languages: projectData.languages && projectData.languages.length > 0 ? projectData.languages : ['html', 'css', 'js'],
    htmlCode: projectData.htmlCode || '',
    cssCode: projectData.cssCode || '',
    jsCode: projectData.jsCode || '',
    ...(typeof projectData.entry === 'string' ? { entry: projectData.entry } : {}),
    ...(typeof projectData.autoLink === 'boolean' ? { autoLink: projectData.autoLink } : {}),
    ...(typeof projectData.filesInSubcollection === 'boolean' ? { filesInSubcollection: projectData.filesInSubcollection } : {}),
    ...(Array.isArray(projectData.fileIndex) ? { fileIndex: projectData.fileIndex } : {}),
    ...(sanitizedVfs ? { vfsNodes: sanitizedVfs } : {}),
    isShared: !!projectData.isShared,
    authorEmail: formatPublicEmailOrUsername(projectData.authorEmail) || undefined,
    createdAt: now,
    updatedAt: now,
  };

  // If user is guest or not authenticated, persist in localStorage
  if (!userId || userId === 'guest') {
    const list = getGuestProjects();
    const existingIdx = list.findIndex((p) => p.id === projectId);
    if (existingIdx >= 0) {
      list[existingIdx] = {
        ...list[existingIdx],
        ...project,
        createdAt: list[existingIdx].createdAt,
        updatedAt: now,
      };
    } else {
      list.unshift(project);
    }
    saveGuestProjects(list);
    return project;
  }

  if (!db) throw new Error('Cơ sở dữ liệu Firestore chưa được kết nối');
  if (sanitizedVfs && JSON.stringify(sanitizedVfs).length > MAX_PERSONAL_VFS_JSON_BYTES) {
    throw new Error('Tổng dung lượng tệp dự án vượt quá giới hạn lưu trữ đám mây (~850 KB).');
  }
  const docPath = `users/${userId}/projects/${projectId}`;

  try {
    const docRef = doc(db, 'users', userId, 'projects', projectId);
    // Clean any undefined properties to prevent Firestore SDK validation errors
    const cleanProject: Record<string, any> = {};
    for (const [key, value] of Object.entries(project)) {
      if (value !== undefined) {
        cleanProject[key] = value;
      }
    }
    await setDoc(docRef, cleanProject);
    return project;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

/**
 * Cập nhật một phần dự án (HTML, CSS, JS, cấu trúc nhiều tệp, tiêu đề, mô tả, ngôn ngữ, trạng thái chia sẻ)
 */
export async function updateProject(
  userId: string,
  projectId: string,
  updates: Partial<
    Pick<
      Project,
      | 'title'
      | 'description'
      | 'languages'
      | 'htmlCode'
      | 'cssCode'
      | 'jsCode'
      | 'entry'
      | 'autoLink'
      | 'filesInSubcollection'
      | 'fileIndex'
      | 'vfsNodes'
      | 'isShared'
      | 'sharedAt'
      | 'authorEmail'
    >
  >
): Promise<void> {
  const now = new Date().toISOString();
  const sanitizedVfs =
    updates.vfsNodes !== undefined ? sanitizeVfsNodesMap(updates.vfsNodes) : undefined;

  // If user is guest, update localStorage
  if (!userId || userId === 'guest') {
    const list = getGuestProjects();
    const existingIdx = list.findIndex((p) => p.id === projectId);
    if (existingIdx >= 0) {
      list[existingIdx] = {
        ...list[existingIdx],
        ...updates,
        ...(updates.vfsNodes !== undefined ? { vfsNodes: sanitizedVfs } : {}),
        title: updates.title !== undefined ? updates.title.trim() : list[existingIdx].title,
        description: updates.description !== undefined ? updates.description.trim() : list[existingIdx].description,
        languages: updates.languages !== undefined ? updates.languages : list[existingIdx].languages,
        updatedAt: now,
      };
      saveGuestProjects(list);
    }
    return;
  }

  if (!db) throw new Error('Cơ sở dữ liệu Firestore chưa được kết nối');
  if (sanitizedVfs && JSON.stringify(sanitizedVfs).length > MAX_PERSONAL_VFS_JSON_BYTES) {
    throw new Error('Tổng dung lượng tệp dự án vượt quá giới hạn lưu trữ đám mây (~850 KB).');
  }
  const docPath = `users/${userId}/projects/${projectId}`;

  try {
    const docRef = doc(db, 'users', userId, 'projects', projectId);
    const payload: Record<string, any> = {
      ...updates,
      ...(updates.vfsNodes !== undefined ? { vfsNodes: sanitizedVfs } : {}),
      updatedAt: now,
    };
    if (payload.title !== undefined) {
      payload.title = payload.title.trim();
    }
    if (payload.description !== undefined) {
      payload.description = payload.description.trim();
    }
    if (payload.authorEmail !== undefined) {
      payload.authorEmail = formatPublicEmailOrUsername(payload.authorEmail) || '';
    }
    // Clean any undefined properties
    const cleanPayload: Record<string, any> = {};
    for (const [key, value] of Object.entries(payload)) {
      if (value !== undefined) {
        cleanPayload[key] = value;
      }
    }
    await updateDoc(docRef, cleanPayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

/**
 * Bật / tắt tính năng chia sẻ dự án công khai
 */
export async function toggleShareProject(
  userId: string,
  projectId: string,
  isShared: boolean,
  authorEmail?: string
): Promise<void> {
  const updates: any = {
    isShared,
    sharedAt: isShared ? new Date().toISOString() : null,
  };
  if (authorEmail) {
    updates.authorEmail = authorEmail;
  }
  await updateProject(userId, projectId, updates);
}

/**
 * Sao chép (Fork) dự án được chia sẻ về tài khoản của người dùng hiện tại
 */
export async function forkProject(
  targetUserId: string,
  targetEmail: string,
  sourceProject: Project
): Promise<Project> {
  const newTitle = `Bản sao của ${sourceProject.title}`.slice(0, 60);
  return await saveProject(targetUserId, {
    title: newTitle,
    description: sourceProject.description,
    languages: sourceProject.languages,
    htmlCode: sourceProject.htmlCode,
    cssCode: sourceProject.cssCode,
    jsCode: sourceProject.jsCode,
    vfsNodes: sourceProject.vfsNodes,
    authorEmail: targetEmail,
    isShared: false,
  });
}

/**
 * Xóa một dự án khỏi Firestore (hoặc localStorage cho khách)
 */
export async function deleteProject(userId: string, projectId: string): Promise<void> {
  await deleteAllGuestProjectFiles(projectId);
  if (!userId || userId === 'guest') {
    const list = getGuestProjects();
    const remaining = list.filter((p) => p.id !== projectId);
    saveGuestProjects(remaining);
    return;
  }

  if (!db) throw new Error('Cơ sở dữ liệu Firestore chưa được kết nối');
  const docPath = `users/${userId}/projects/${projectId}`;

  try {
    const docRef = doc(db, 'users', userId, 'projects', projectId);
    await deleteDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

/**
 * Lưu một tệp đơn lẻ vào subcollection users/{uid}/projects/{pid}/files/{fileId}
 * (hoặc IndexedDB cho khách). Chỉ ghi đúng tệp thay đổi để tiết kiệm lượt ghi gói Spark.
 */
export async function saveProjectFile(
  userId: string,
  projectId: string,
  file: ProjectFile
): Promise<void> {
  if (!userId || userId === 'guest') {
    await saveGuestProjectFile(projectId, file);
    return;
  }
  if (!db) throw new Error('Cơ sở dữ liệu Firestore chưa được kết nối');
  const filePath = `users/${userId}/projects/${projectId}/files/${file.id}`;
  try {
    const ref = doc(db, 'users', userId, 'projects', projectId, 'files', file.id);
    const payload: Record<string, any> = {
      id: file.id,
      path: file.path,
      kind: file.kind,
      mime: file.mime,
      size: file.size,
      updatedAt: file.updatedAt,
      ...(file.kind === 'text' ? { content: file.content ?? '' } : { data: file.data ?? '' }),
      ...(file.assetId ? { assetId: file.assetId } : {}),
    };
    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, filePath);
  }
}

export async function loadProjectFiles(
  userId: string,
  projectId: string
): Promise<ProjectFile[]> {
  if (!userId || userId === 'guest') {
    return await loadGuestProjectFiles(projectId);
  }
  if (!db) return [];
  const colPath = `users/${userId}/projects/${projectId}/files`;
  try {
    const colRef = collection(db, 'users', userId, 'projects', projectId, 'files');
    const snap = await getDocs(colRef);
    const files: ProjectFile[] = [];
    snap.forEach((d) => {
      const data = d.data();
      if (!data?.path || !data?.kind) return;
      files.push({
        id: data.id || d.id,
        path: String(data.path),
        kind: data.kind,
        mime: String(data.mime || 'text/plain'),
        ...(data.kind === 'text' ? { content: String(data.content ?? '') } : { data: String(data.data ?? '') }),
        size: Number(data.size) || 0,
        updatedAt: Number(data.updatedAt) || Date.now(),
        ...(data.assetId ? { assetId: String(data.assetId) } : {}),
      });
    });
    return files;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colPath);
  }
}

export async function deleteProjectFile(
  userId: string,
  projectId: string,
  fileId: string
): Promise<void> {
  if (!userId || userId === 'guest') {
    await deleteGuestProjectFile(projectId, fileId);
    return;
  }
  if (!db) return;
  const filePath = `users/${userId}/projects/${projectId}/files/${fileId}`;
  try {
    const ref = doc(db, 'users', userId, 'projects', projectId, 'files', fileId);
    await deleteDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, filePath);
  }
}

