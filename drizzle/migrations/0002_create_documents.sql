CREATE TABLE public.documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  file_name text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 255),
  file_type text NOT NULL CHECK (file_type IN ('pdf', 'docx', 'txt')),
  file_size_bytes bigint NOT NULL CHECK (file_size_bytes > 0),
  storage_path text,
  processing_status text NOT NULL DEFAULT 'awaiting_ai' CHECK (processing_status IN ('awaiting_ai', 'processing', 'ready', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.documents TO authenticated;
GRANT ALL ON public.documents TO service_role;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can manage their own documents"
ON public.documents FOR ALL TO authenticated
USING (user_id = (select auth.uid()))
WITH CHECK (user_id = (select auth.uid()));
CREATE INDEX documents_user_id_created_at_idx ON public.documents (user_id, created_at DESC);