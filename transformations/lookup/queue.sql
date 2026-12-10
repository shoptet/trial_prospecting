-- Trial lookup queue (Snowflake SQL transformation).
--
-- Input mapping (bucket in.c-l0-salesforce-selection): "project_c", "lead", "user".
-- Outputs: "lookup_queue" -> out.c-trial-prospecting.lookup_queue, "customer_ico" (below).
--
-- One row per CZ trial created in the last 30 days (never today) without an Account, with the signals the
-- Python step needs. Everything that can be answered from Salesforce is answered here: SF phone and IČO
-- sources, an existing Shoptet customer with the same IČO, a duplicate registration with the same e-mail.
-- No phone numbers and no full e-mail addresses leave this step: only flags, sources and the e-mail domain.

CREATE OR REPLACE TABLE "lookup_queue" AS
WITH projects AS (
  SELECT *
  FROM "project_c"
  WHERE "IsDeleted" = 'false'
  QUALIFY ROW_NUMBER() OVER (PARTITION BY "Id" ORDER BY "LastModifiedDate" DESC) = 1
),
leads AS (
  SELECT *
  FROM "lead"
  WHERE "IsDeleted" = 'false'
  QUALIFY ROW_NUMBER() OVER (PARTITION BY "Id" ORDER BY "LastModifiedDate" DESC) = 1
),
users AS (
  SELECT "Id", "Name" FROM "user"
  QUALIFY ROW_NUMBER() OVER (PARTITION BY "Id" ORDER BY "LastModifiedDate" DESC) = 1
),
trials AS (
  SELECT
    p.*,
    LOWER(TRIM(NULLIF(p."Email__c", ''))) AS email_lc,
    TRY_TO_TIMESTAMP(NULLIF(p."CreatedDate", '')) AS created_ts
  FROM projects p
  WHERE p."Mode__c" = 'Trial'
    AND NULLIF(p."Account__c", '') IS NULL
    AND p."Internal_Project__c" = 'shoptet.cz'
    AND TRY_TO_TIMESTAMP(NULLIF(p."CreatedDate", '')) >= DATEADD(day, -30, CURRENT_DATE)
    AND CONVERT_TIMEZONE('UTC', 'Europe/Prague', TRY_TO_TIMESTAMP(NULLIF(p."CreatedDate", '')))::DATE
        < CONVERT_TIMEZONE('Europe/Prague', CURRENT_TIMESTAMP)::DATE
    AND NOT (LOWER(p."Email__c") LIKE '%@shoptet.cz'
          OR LOWER(p."Email__c") LIKE '%@shoptet.sk'
          OR LOWER(p."Email__c") LIKE '%@team.blue')
),
-- Clean 8-digit IČO candidates from the project and its lead (placeholders dropped).
ico AS (
  SELECT
    t."Id" AS sf_project_id,
    IFF(REGEXP_LIKE(LPAD(REGEXP_REPLACE(t."ICO__c", '[^0-9]', ''), 8, '0'), '[0-9]{8}')
        AND LPAD(REGEXP_REPLACE(t."ICO__c", '[^0-9]', ''), 8, '0') NOT IN ('12345678', '11111111', '00000000')
        AND LENGTH(REGEXP_REPLACE(t."ICO__c", '[^0-9]', '')) BETWEEN 6 AND 8,
        LPAD(REGEXP_REPLACE(t."ICO__c", '[^0-9]', ''), 8, '0'), NULL) AS ico_project,
    IFF(REGEXP_LIKE(LPAD(REGEXP_REPLACE(l."ICO__c", '[^0-9]', ''), 8, '0'), '[0-9]{8}')
        AND LPAD(REGEXP_REPLACE(l."ICO__c", '[^0-9]', ''), 8, '0') NOT IN ('12345678', '11111111', '00000000')
        AND LENGTH(REGEXP_REPLACE(l."ICO__c", '[^0-9]', '')) BETWEEN 6 AND 8,
        LPAD(REGEXP_REPLACE(l."ICO__c", '[^0-9]', ''), 8, '0'), NULL) AS ico_lead
  FROM trials t
  LEFT JOIN leads l ON l."Id" = NULLIF(t."Lead__c", '')
),
-- Every IČO that already belongs to a production project or a customer account.
customer_ico AS (
  SELECT
    LPAD(REGEXP_REPLACE(p."ICO__c", '[^0-9]', ''), 8, '0') AS ico,
    LISTAGG(DISTINCT p."Eshop_ID__c", ',') WITHIN GROUP (ORDER BY p."Eshop_ID__c") AS eshop_ids
  FROM projects p
  WHERE (p."Mode__c" = 'Production' OR NULLIF(p."Account__c", '') IS NOT NULL)
    AND LENGTH(REGEXP_REPLACE(p."ICO__c", '[^0-9]', '')) BETWEEN 6 AND 8
  GROUP BY 1
),
-- Older projects registered with the same e-mail that already carry a phone or an IČO.
dup AS (
  SELECT
    t."Id" AS sf_project_id,
    LISTAGG(DISTINCT o."Eshop_ID__c", ',') WITHIN GROUP (ORDER BY o."Eshop_ID__c") AS dup_eshop_ids,
    MAX(IFF(NULLIF(o."Phone__c", '') IS NOT NULL, 1, 0)) = 1 AS dup_has_phone,
    MAX(IFF(LENGTH(REGEXP_REPLACE(o."ICO__c", '[^0-9]', '')) BETWEEN 6 AND 8, 1, 0)) = 1 AS dup_has_ico
  FROM trials t
  JOIN projects o
    ON LOWER(TRIM(o."Email__c")) = t.email_lc
   AND o."Id" <> t."Id"
   AND TRY_TO_TIMESTAMP(NULLIF(o."CreatedDate", '')) < t.created_ts
  WHERE t.email_lc IS NOT NULL
  GROUP BY 1
)
SELECT
  TRY_TO_NUMBER(t."Eshop_ID__c")                                    AS eshop_id,
  t."Id"                                                            AS sf_project_id,
  CONVERT_TIMEZONE('UTC', 'Europe/Prague', t.created_ts)::DATE      AS created_date,
  SPLIT_PART(t.email_lc, '@', 2)                                    AS email_domain,
  t."Generic_Email__c" = 'true'                                     AS is_freemail,
  -- Test and agency registrations, decided here so the local part never leaves SQL.
  REGEXP_LIKE(SPLIT_PART(t.email_lc, '@', 1), '(testovani|qa-?test|test[0-9]*|shoptet).*')
                                                                    AS is_test_or_partner_address,
  NULLIF(t."Lead__c", '')                                           AS sf_lead_id,
  lu."Name"                                                         AS lead_owner,
  NULLIF(TRIM(t."Company__c"), '')                                  AS company_name_project,
  NULLIF(TRIM(t."Project_Name__c"), '')                             AS project_name,
  NULLIF(TRIM(l."Company"), '')                                     AS company_name_lead,
  NULLIF(TRIM(t."Project_Url__c"), '')                              AS project_url,
  TRY_TO_NUMBER(NULLIF(t."Number_of_Customers_Products__c", ''))    AS products,
  TRY_TO_NUMBER(NULLIF(t."Number_of_Logins__c", ''))                AS logins,
  NULLIF(t."Customization__c", '')                                  AS customization,
  NULLIF(t."Project_Category__c", '')                               AS project_category,
  -- Phone in Salesforce, in the methodology's order: project, then lead.
  CASE
    WHEN NULLIF(t."Phone__c", '') IS NOT NULL THEN 'na projektu v SF'
    WHEN NULLIF(l."Phone", '') IS NOT NULL OR NULLIF(l."MobilePhone", '') IS NOT NULL THEN 'na leadu v SF'
    WHEN d.dup_has_phone THEN 'na starším projektu se stejným e-mailem'
  END                                                               AS phone_sf_source,
  i.ico_project,
  i.ico_lead,
  d.dup_eshop_ids,
  d.dup_has_ico,
  COALESCE(cp.eshop_ids, cl.eshop_ids)                              AS customer_eshop_ids_same_ico
FROM trials t
LEFT JOIN leads l        ON l."Id" = NULLIF(t."Lead__c", '')
LEFT JOIN users lu       ON lu."Id" = l."OwnerId"
LEFT JOIN ico i          ON i.sf_project_id = t."Id"
LEFT JOIN dup d          ON d.sf_project_id = t."Id"
LEFT JOIN customer_ico cp ON cp.ico = i.ico_project
LEFT JOIN customer_ico cl ON cl.ico = i.ico_lead
WHERE TRY_TO_NUMBER(t."Eshop_ID__c") IS NOT NULL;

-- Output: "customer_ico" -> out.c-trial-prospecting.lookup_customer_ico
-- IČO of every production project or customer account, so the Python step can tell that an IČO it found
-- on the web already belongs to a Shoptet customer.
CREATE OR REPLACE TABLE "customer_ico" AS
SELECT
  LPAD(REGEXP_REPLACE(p."ICO__c", '[^0-9]', ''), 8, '0') AS ico,
  LISTAGG(DISTINCT p."Eshop_ID__c", ',') WITHIN GROUP (ORDER BY p."Eshop_ID__c") AS eshop_ids
FROM (
  SELECT *
  FROM "project_c"
  WHERE "IsDeleted" = 'false'
  QUALIFY ROW_NUMBER() OVER (PARTITION BY "Id" ORDER BY "LastModifiedDate" DESC) = 1
) p
WHERE (p."Mode__c" = 'Production' OR NULLIF(p."Account__c", '') IS NOT NULL)
  AND LENGTH(REGEXP_REPLACE(p."ICO__c", '[^0-9]', '')) BETWEEN 6 AND 8
GROUP BY 1;
