import { collection, deleteDoc, doc, getDoc, getDocs, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { PROJECT_LIMITS } from '../lib/projectFileRules';
import { ProjectFileKind } from '../types';

export interface CollabAssetDoc {
  id: string;
  projectId: string;
  path: string;
  kind: Exclude<ProjectFileKind, 'text'>;
  mime: string;
  data: string;
  size: number;
  createdBy: string;
  createdAt: string;
}

export async function uploadCollabAsset(params: {
  projectId: string;
  assetId: string;
  path: string;
  kind: Exclude<ProjectFileKind, 'text'>;
  mime: string;
  data: string;
  size: number;
  userId: string;
}): Promise<CollabAssetDoc> {
  if (params.size > PROJECT_LIMITS.MAX_TEAM_BINARY_BYTES) {
    throw new Error('Tệp nhị phân của dự án nhóm không được vượt quá 300 KB.');
  }
  if (!db) throw new Error('Cơ sở dữ liệu Firestore chưa sẵn sàng.');

  const colPath = `collabProjects/${params.projectId}/assets/${params.assetId}`;
  const docData: CollabAssetDoc = {
    id: params.assetId,
    projectId: params.projectId,
    path: params.path,
    kind: params.kind,
    mime: params.mime,
    data: params.data,
    size: params.size,
    createdBy: params.userId,
    createdAt: new Date().toISOString(),
  };
  try {
    const ref = doc(db, 'collabProjects', params.projectId, 'assets', params.assetId);
    await setDoc(ref, docData);
    return docData;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, colPath);
  }
}

export async function getCollabAsset(
  projectId: string,
  assetId: string
): Promise<CollabAssetDoc | null> {
  if (!db) return null;
  const docPath = `collabProjects/${projectId}/assets/${assetId}`;
  try {
    const ref = doc(db, 'collabProjects', projectId, 'assets', assetId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    return snap.data() as CollabAssetDoc;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, docPath);
  }
}

export async function listCollabAssets(projectId: string): Promise<CollabAssetDoc[]> {
  if (!db) return [];
  const colPath = `collabProjects/${projectId}/assets`;
  try {
    const colRef = collection(db, 'collabProjects', projectId, 'assets');
    const snap = await getDocs(colRef);
    const list: CollabAssetDoc[] = [];
    snap.forEach((d) => {
      list.push(d.data() as CollabAssetDoc);
    });
    return list;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colPath);
  }
}

export async function deleteCollabAsset(projectId: string, assetId: string): Promise<void> {
  if (!db) return;
  const docPath = `collabProjects/${projectId}/assets/${assetId}`;
  try {
    const ref = doc(db, 'collabProjects', projectId, 'assets', assetId);
    await deleteDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}
