-- Pupils may edit their own work while it waits for a teacher. Run after
-- 20261217_review_all_work_multi_photo.sql. Safe to run more than once.

-- When the pupil last changed the work, so a teacher can see it moved on since it was sent.
alter table public.submissions add column if not exists edited_at timestamptz;

-- The only way to change a submission. It repeats the insert trigger's rules, and refuses once a
-- teacher has reviewed the work (errcode LSK01), so nothing approved or returned can change after.
-- Returns the photo paths the edit dropped, for the caller to delete from Storage.
create or replace function public.edit_pending_submission(
  p_submission_id uuid,
  p_reflection text,
  p_evidence_paths text[]
)
returns text[]
language plpgsql
security definer set search_path = ''
as $$
declare target public.submissions;
declare activity_mode public.learning_mode;
declare new_paths text[] := coalesce(p_evidence_paths, '{}');
declare old_paths text[];
begin
  select * into target from public.submissions where id = p_submission_id for update;
  if target.id is null or target.student_id is distinct from (select auth.uid()) then
    raise exception 'Submission not found';
  end if;
  if target.status <> 'pending' then
    raise exception 'Submission has already been reviewed' using errcode = 'LSK01';
  end if;
  if char_length(trim(coalesce(p_reflection, ''))) < 100 then
    raise exception 'Reflections need at least 100 characters';
  end if;
  if char_length(trim(p_reflection)) > 2000 then
    raise exception 'Reflections can be at most 2000 characters';
  end if;
  if cardinality(new_paths) > 5 then raise exception 'At most five photos'; end if;
  if exists (
    select 1 from unnest(new_paths) as photo(path)
    where private.path_owner(photo.path) is distinct from target.student_id
  ) then
    raise exception 'Photo evidence must belong to the student';
  end if;
  if exists (
    select 1 from unnest(new_paths) as photo(path)
    where not exists (
      select 1 from storage.objects object
      where object.bucket_id = 'evidence' and object.name = photo.path
    )
  ) then
    raise exception 'Photo evidence was not uploaded';
  end if;
  select mode into activity_mode from public.activities where id = target.activity_id;
  if activity_mode = 'field' and cardinality(new_paths) = 0 then
    raise exception 'Field activities require student-owned photo evidence';
  end if;

  old_paths := case
    when cardinality(target.evidence_paths) > 0 then target.evidence_paths
    when target.evidence_path is not null then array[target.evidence_path]
    else '{}'::text[]
  end;

  update public.submissions
  set reflection = trim(p_reflection),
      evidence_paths = new_paths,
      evidence_path = new_paths[1],
      edited_at = now()
  where id = p_submission_id;

  return array(select path from unnest(old_paths) as old(path) where not (path = any(new_paths)));
end;
$$;

revoke all on function public.edit_pending_submission(uuid, text, text[]) from public;
grant execute on function public.edit_pending_submission(uuid, text, text[]) to authenticated;
