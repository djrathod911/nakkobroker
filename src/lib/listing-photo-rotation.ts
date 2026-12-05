import { isValidListingPhotoPath } from "@/lib/listing-photo-access";

export type ListingPhotoPathMap = Record<string, string>;

export interface ListingPhotoStorageOperations {
  move: (
    sourcePath: string,
    destinationPath: string,
  ) => Promise<{ error: { message?: string } | null }>;
}

export function createListingPhotoPathMap(
  ownerId: string,
  paths: string[],
  createId: () => string = () => crypto.randomUUID(),
): ListingPhotoPathMap {
  const mapping: ListingPhotoPathMap = {};

  for (const path of new Set(paths)) {
    if (!isValidListingPhotoPath(path) || !path.startsWith(`${ownerId}/`)) {
      throw new Error("This listing contains an invalid photo path");
    }

    const fileName = path.slice(ownerId.length + 1);
    const extensionStart = fileName.lastIndexOf(".");
    const extension = extensionStart >= 0 ? fileName.slice(extensionStart + 1, extensionStart + 13) : "";
    const nextPath = `${ownerId}/revoked-${createId()}${extension ? `.${extension}` : ""}`;
    if (!isValidListingPhotoPath(nextPath)) {
      throw new Error("Could not create a safe replacement photo path");
    }
    mapping[path] = nextPath;
  }

  return mapping;
}

export function mapListingPhotoPaths(
  paths: string[],
  mapping: ListingPhotoPathMap,
): string[] {
  return paths.map((path) => mapping[path] ?? path);
}

export function needsListingPhotoRotation(path: string): boolean {
  const fileName = path.split("/")[1] ?? "";
  return !fileName.startsWith("revoked-");
}

export async function moveListingPhotoObjects(
  storage: ListingPhotoStorageOperations,
  ownerId: string,
  paths: string[],
  persistPaths: (paths: string[]) => Promise<void>,
  createId?: () => string,
): Promise<ListingPhotoPathMap> {
  const uniquePaths = [...new Set(paths)];
  const mapping = createListingPhotoPathMap(ownerId, uniquePaths, createId);
  const moved: Array<{ sourcePath: string; destinationPath: string }> = [];

  try {
    for (const sourcePath of uniquePaths) {
      const destinationPath = mapping[sourcePath];
      if (!destinationPath) throw new Error("Could not create a replacement photo path");
      const { error } = await storage.move(sourcePath, destinationPath);
      if (error) throw error;
      moved.push({ sourcePath, destinationPath });
    }

    await persistPaths(mapListingPhotoPaths(paths, mapping));
    return mapping;
  } catch {
    let rollbackFailed = false;
    for (const file of moved.reverse()) {
      const { error } = await storage.move(file.destinationPath, file.sourcePath);
      if (error) rollbackFailed = true;
    }
    if (rollbackFailed) {
      throw new Error("Photo access could not be restored; keep this listing hidden until it is checked.");
    }
    throw new Error("Could not update the listing photos safely.");
  }
}