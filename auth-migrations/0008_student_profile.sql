-- Grade, class and number a verified student enters after passing verification.
-- The timetable opens on this grade and class by default.
ALTER TABLE members ADD COLUMN student_grade INTEGER CHECK(student_grade BETWEEN 1 AND 3);
ALTER TABLE members ADD COLUMN student_class INTEGER CHECK(student_class BETWEEN 1 AND 20);
ALTER TABLE members ADD COLUMN student_number INTEGER CHECK(student_number BETWEEN 1 AND 50);
