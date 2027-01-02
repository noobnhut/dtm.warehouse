export const DEFAULT_PACKERS = ['Danh', 'Nhựt', 'Hu Tiếu Mì Bò', 'Tùng', 'Chung', 'Lam', 'Quang', 'Hiếu'] as const;
export const MANAGER_USERNAME = 'dustyman.danh';

export type UserRole = 'quản lý' | 'nhân viên';

export interface AuthUserProfile {
  id: number;
  displayName: string;
  username: string;
  avatarUrl: string | null;
  role: UserRole;
  isActive: boolean;
  mustChangePassword: boolean;
}

export interface ManagedUserItem {
  id: number;
  displayName: string;
  username: string;
  avatarUrl: string | null;
  role: UserRole;
  isActive: boolean;
  mustChangePassword: boolean;
  createdBy: number | null;
  createdByName: string;
  createdAt: number;
  updatedBy: number | null;
  updatedByName: string;
  updatedAt: number;
  deactivatedAt: number | null;
  lastLoginAt: number | null;
  relatedCount: number;
}

export interface AuditLogItem {
  id: number;
  actorUserId: number | null;
  actorUsername: string;
  actorDisplayName: string;
  action: string;
  entityType: string;
  entityId: string;
  entityCode: string;
  reason: string;
  details: Record<string, unknown> | null;
  ipAddress: string;
  createdAt: number;
}

export type RecordStatus = 'active' | 'cancelled';

export type PackerName = (typeof DEFAULT_PACKERS)[number] | string;
export type ScanMode = 'QUICK_SHARE' | 'UNBOXING_RETURN';
export type ShareTarget = 'ZALO' | 'MESSENGER' | 'BOTH' | 'CHOOSER' | 'COPY_ONLY' | '';
export type VideoQuality = 'HD_720' | 'FHD_1080';
export type AppTab =
  | 'scan'
  | 'packing'
  | 'return'
  | 'videos'
  | 'find'
  | 'manage-products'
  | 'manage-accounts'
  | 'history';

export interface ScanRecord {
  id?: number;
  serverId?: number;
  code: string;
  barcodeFormat: string;
  mode: ScanMode;
  note: string;
  sharedTarget: string;
  videoDisplayName?: string;
  videoMimeType?: string;
  videoDurationSec: number;
  videoThumbnail?: string;
  videoSizeBytes?: number;
  hasServerVideo?: boolean;
  canAccessVideo?: boolean;
  videoUrl?: string;
  synced?: number; // 1 synced with server, 0 pending
  createdAt: number;
  createdByUserId?: number | null;
  createdByUsername?: string;
  createdByName?: string;
  updatedByUsername?: string;
  updatedAt?: number | null;
  status?: RecordStatus;
  cancelledByUsername?: string;
  cancelledAt?: number | null;
  cancelReason?: string;
}

export interface PackingRecord {
  id?: number;
  serverId?: number;
  orderCode: string;
  packerName: string;
  packedAt: number;
  note: string;
  synced?: number; // 1 synced with server, 0 pending
  createdByUserId?: number | null;
  createdByUsername?: string;
  updatedByUsername?: string;
  updatedAt?: number | null;
  status?: RecordStatus;
  cancelledByUsername?: string;
  cancelledAt?: number | null;
  cancelReason?: string;
}

export interface ProductItem {
  id: number;
  product_code: string;
  name: string;
  category: string;
  color: string;
  size: string;
  seller_sku: string;
  opening_stock: number;
  location: string;
  image_file: string;
  imageUrl: string | null;
}

export interface ProductFilters {
  categories: string[];
  colors: string[];
  sizes: string[];
  totalProducts: number;
}

export interface AppSettings {
  autoCopyOnScan: boolean;
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  videoQuality: VideoQuality;
  orderTemplate: string;
  unboxingTemplate: string;
  zaloGroupName: string;
  zaloGroupUrl: string;
  messengerGroupName: string;
  messengerGroupUrl: string;
  lastSelectedPacker: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  autoCopyOnScan: true,
  soundEnabled: true,
  vibrationEnabled: true,
  videoQuality: 'HD_720',
  orderTemplate: 'Mã đơn: {code}',
  unboxingTemplate: 'Video mở hàng hoàn đơn: {code}',
  zaloGroupName: '',
  zaloGroupUrl: '',
  messengerGroupName: '',
  messengerGroupUrl: '',
  lastSelectedPacker: DEFAULT_PACKERS[0],
};

export interface ShareQueueItem {
  scanId?: number;
  serverId?: number;
  code: string;
  displayName: string;
  videoUrl?: string;
  mimeType: string;
  message: string;
  sharedTarget?: string;
}
