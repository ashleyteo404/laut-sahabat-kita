-- Every activity now waits for a teacher, reflections need at least 100 characters, and field work
-- may carry up to five photos. Safe to run more than once.

-- Reflections: the table only refuses blank text. The 100-character minimum applies when work is
-- submitted (see the trigger below), because a table check is re-tested on every update and would
-- stop teachers approving older, shorter reflections.
alter table public.submissions drop constraint if exists submissions_reflection_check;
alter table public.submissions
  add constraint submissions_reflection_check check (char_length(trim(reflection)) >= 1);

-- Several photos per submission. `evidence_path` stays, holding the first photo, for older readers.
alter table public.submissions add column if not exists evidence_paths text[] not null default '{}';
update public.submissions set evidence_paths = array[evidence_path]
where evidence_path is not null and cardinality(evidence_paths) = 0;
alter table public.submissions drop constraint if exists submissions_evidence_paths_check;
alter table public.submissions
  add constraint submissions_evidence_paths_check check (cardinality(evidence_paths) <= 5);

-- Students cannot choose approval state: every submission waits for a teacher.
create or replace function public.enforce_submission_state()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
declare activity_mode public.learning_mode;
begin
  if (select auth.uid()) is not null and new.student_id <> (select auth.uid()) then
    raise exception 'Students may only submit their own work';
  end if;
  select mode into activity_mode from public.activities where id = new.activity_id and published = true;
  if activity_mode is null then raise exception 'Activity is not available'; end if;
  if not exists (
    select 1 from public.profiles
    where id = new.student_id and role = 'student'
  ) then raise exception 'Only student profiles may submit activities'; end if;
  if exists (
    select 1 from public.submissions
    where student_id = new.student_id
      and activity_id = new.activity_id
      and status in ('pending', 'approved')
  ) then raise exception 'This activity already has an active or approved submission'; end if;
  if char_length(trim(new.reflection)) < 100 then
    raise exception 'Reflections need at least 100 characters';
  end if;

  -- An older app version sends a single path only.
  if cardinality(new.evidence_paths) = 0 and new.evidence_path is not null then
    new.evidence_paths := array[new.evidence_path];
  end if;
  if exists (
    select 1 from unnest(new.evidence_paths) as photo(path)
    where private.path_owner(photo.path) is distinct from new.student_id
  ) then
    raise exception 'Photo evidence must belong to the student';
  end if;
  if exists (
    select 1 from unnest(new.evidence_paths) as photo(path)
    where not exists (
      select 1 from storage.objects object
      where object.bucket_id = 'evidence' and object.name = photo.path
    )
  ) then
    raise exception 'Photo evidence was not uploaded';
  end if;
  if activity_mode = 'field' and cardinality(new.evidence_paths) = 0 then
    raise exception 'Field activities require student-owned photo evidence';
  end if;
  new.evidence_path := new.evidence_paths[1];

  new.status := 'pending';
  new.reviewed_by := null;
  new.reviewed_at := null;
  new.review_note := null;
  return new;
end;
$$;

-- Approval awards the badge tier that matches the activity: learning for online, explorer for field.
create or replace function public.review_submission(
  p_submission_id uuid,
  p_approve boolean,
  p_note text default null
)
returns void
language plpgsql
security definer set search_path = ''
as $$
declare target public.submissions;
declare activity_badge text;
declare activity_tier public.badge_tier;
begin
  select * into target from public.submissions where id = p_submission_id for update;
  if target.id is null then raise exception 'Submission not found'; end if;
  if not private.can_review_student(target.student_id) then raise exception 'Not authorized to review this student'; end if;
  if target.status <> 'pending' then raise exception 'Submission has already been reviewed'; end if;

  update public.submissions
  set status = case when p_approve then 'approved'::public.submission_status else 'returned'::public.submission_status end,
      review_note = nullif(trim(p_note), ''),
      reviewed_by = (select auth.uid()),
      reviewed_at = now()
  where id = p_submission_id;

  if p_approve then
    select badge_id,
           case when mode = 'field' then 'explorer'::public.badge_tier else 'learning'::public.badge_tier end
      into activity_badge, activity_tier
    from public.activities where id = target.activity_id;
    insert into public.student_badges (student_id, badge_id, award_tier, source_submission_id, awarded_by)
    values (target.student_id, activity_badge, activity_tier, target.id, (select auth.uid()))
    on conflict (student_id, badge_id, award_tier) do nothing;
  end if;
end;
$$;

revoke all on function public.review_submission(uuid, boolean, text) from public;
grant execute on function public.review_submission(uuid, boolean, text) to authenticated;
