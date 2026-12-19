-- La progettazione iniziale è inclusa in design_packaging.
CREATE TABLE IF NOT EXISTS com_oil_labels (
 company_id uuid PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
 name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 48),
 style text NOT NULL CHECK (style IN ('estate','family','signature')),
 updated_at timestamptz NOT NULL
);
