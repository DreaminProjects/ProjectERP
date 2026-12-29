-- Company Operations Calendar: holiday classification + government lock.
ALTER TABLE hr_holidays ADD COLUMN IF NOT EXISTS classification TEXT NOT NULL DEFAULT 'holiday'
  CHECK (classification IN ('holiday', 'observance', 'government-locked'));
ALTER TABLE hr_holidays ADD COLUMN IF NOT EXISTS locked BOOLEAN NOT NULL DEFAULT false;
UPDATE hr_holidays SET classification = 'government-locked', locked = true
  WHERE source = 'government-locked' AND locked = false;
