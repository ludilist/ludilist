-- Stored records predate the list of awards, which the merge expects in every one of them.
UPDATE "source_records" SET "payload" = "payload" || '{"awards": []}'::jsonb WHERE NOT ("payload" ? 'awards');
