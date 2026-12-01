export interface ListingPhotoReference {
  status: string;
  photos: string[];
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FILE_NAME_PATTERN = /^[a-z0-9][\w.-]{0,399}$/i;

export function isValidListingPhotoPath(path: string) {
  if (path.length > 512) return false;
  const parts = path.split("/");
  const ownerId = parts[0];
  const fileName = parts[1];
  return parts.length === 2 && !!ownerId && !!fileName && UUID_PATTERN.test(ownerId) && FILE_NAME_PATTERN.test(fileName);
}

export function canReadListingPhoto(userId: string, path: string, references: ListingPhotoReference[]) {
  const ownerId = path.split("/")[0];
  if (ownerId === userId) return true;
  return references.some((listing) => listing.status === "published" && listing.photos.includes(path));
}