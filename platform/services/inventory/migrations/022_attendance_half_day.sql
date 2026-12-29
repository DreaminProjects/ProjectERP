-- Half-day attendance is a real status (not present-with-a-note), so counts,
-- payroll review and history can distinguish it.
ALTER TABLE attendance_entries
  DROP CONSTRAINT IF EXISTS attendance_entries_status_check;
ALTER TABLE attendance_entries
  ADD CONSTRAINT attendance_entries_status_check
  CHECK (status IN ('present', 'absent', 'leave', 'half_day'));
ALTER TABLE attendance_entries
  DROP CONSTRAINT IF EXISTS attendance_entries_check;
ALTER TABLE attendance_entries
  ADD CONSTRAINT attendance_entries_hours_status_check
  CHECK (status IN ('present', 'half_day') OR hours_worked = 0);
