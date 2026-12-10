-- Name search ignores accents: "aventuriers" finds "Les Aventuriers du Rail", "carcassonne" finds "Carcassonne". Available on Neon and in the postgres:16 image.
CREATE EXTENSION IF NOT EXISTS unaccent;
