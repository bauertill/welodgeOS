-- Every problem the guests already reported from their room page, into the call log, linked to its defect.
INSERT INTO "OpsCase" ("id", "kind", "eventId", "propertyId", "slotId", "stayId", "clientId", "reportedBy", "channel", "title", "details", "urgency", "status", "defectId", "reportedAt", "closedAt", "createdAt", "updatedAt")
SELECT
  'gd' || substr(md5(d."id"), 1, 23),
  'ISSUE',
  d."eventId",
  c."propertyId",
  d."slotId",
  d."stayId",
  sr."clientId",
  d."reporterName",
  'GUEST_PAGE',
  left(CASE WHEN d."source" = 'GUEST_CHECK_IN' THEN 'Not as in the check-in report: ' ELSE '' END || coalesce(d."area" || ': ', '') || d."description", 300),
  d."description",
  CASE WHEN d."severity" = 'BEFORE_CHECK_IN' THEN 'URGENT'::"OpsCaseUrgency" ELSE 'NORMAL'::"OpsCaseUrgency" END,
  CASE d."status" WHEN 'CHECKED' THEN 'DONE'::"OpsCaseStatus" WHEN 'FIXED' THEN 'IN_PROGRESS'::"OpsCaseStatus" ELSE 'OPEN'::"OpsCaseStatus" END,
  d."id",
  d."createdAt",
  CASE WHEN d."status" = 'CHECKED' THEN coalesce(d."checkedAt", d."updatedAt") END,
  d."createdAt",
  d."updatedAt"
FROM "Defect" d
JOIN "RoomSlot" s ON s."id" = d."slotId"
JOIN "RoomCategory" c ON c."id" = s."categoryId"
LEFT JOIN "RoomingStay" st ON st."id" = d."stayId"
LEFT JOIN "SalesRequest" sr ON sr."id" = st."salesRequestId"
WHERE d."source" IN ('GUEST', 'GUEST_CHECK_IN')
  AND NOT EXISTS (SELECT 1 FROM "OpsCase" o WHERE o."defectId" = d."id");
