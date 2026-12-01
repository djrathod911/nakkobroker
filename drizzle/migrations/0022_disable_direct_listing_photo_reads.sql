DROP POLICY IF EXISTS "Owners can read own listing photos" ON storage.objects;
DROP POLICY IF EXISTS "Signed-in users read published listing photos" ON storage.objects;