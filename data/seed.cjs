const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

let Database;
try {
  Database = require('better-sqlite3');
} catch (e) {
  Database = null;
}

let sqlite3;
try {
  sqlite3 = require('sqlite3').verbose();
} catch (error) {
  // sqlite3 fallback
}

const dataDir = __dirname;
const dbPath = path.join(dataDir, 'stihl_database.db');
const jsonPath = path.join(dataDir, 'stihl_database.json');
const manifestPath = path.join(dataDir, 'canonical_manifest.json');
const stampPath = path.join(dataDir, '.seed_stamp.json');

function collectSeedInputFiles() {
  const files = [
    __filename,
    jsonPath,
    manifestPath,
    path.join(dataDir, 'official_serial_anchors.json'),
    path.join(dataDir, 'official_serial_ranges.json'),
    path.join(dataDir, 'official_serial_input_aliases.json'),
    path.join(dataDir, 'parts_catalog.json'),
    path.join(dataDir, 'parts_supersessions.json'),
    path.join(dataDir, 'parts_section_enrichment.json'),
    path.join(dataDir, 'parts_model_configurations.json'),
    path.join(dataDir, 'model_part_fitment_section_contexts.json'),
    path.join(dataDir, 'part_fitment_scope_resolutions.json'),
    path.join(dataDir, 'harvest', 'phase54f', 'accepted_evidence.jsonl')
  ];
  for (const manifestFile of ['model_part_fitments.json', 'part_fitment_evidence.json']) {
    const mPath = path.join(dataDir, manifestFile);
    files.push(mPath);
    if (fs.existsSync(mPath)) {
      try {
        const doc = JSON.parse(fs.readFileSync(mPath, 'utf8'));
        for (const sFile of (doc.shard_files || [])) {
          files.push(path.join(dataDir, sFile));
        }
      } catch {}
    }
  }
  return [...new Set(files)].sort();
}

function computeSeedInputsHash() {
  const hash = crypto.createHash('sha256');
  for (const filePath of collectSeedInputFiles()) {
    hash.update(path.relative(dataDir, filePath).replace(/\\/g, '/'));
    if (fs.existsSync(filePath)) {
      hash.update('1');
      hash.update(fs.readFileSync(filePath));
    } else {
      hash.update('0');
    }
  }
  return hash.digest('hex');
}

function isDatabaseUpToDate(inputsHash) {
  if (!Database || !fs.existsSync(dbPath) || !fs.existsSync(stampPath)) return false;
  try {
    const stamp = JSON.parse(fs.readFileSync(stampPath, 'utf8'));
    if (stamp.inputs_hash !== inputsHash) return false;
    const db = new Database(dbPath, { readonly: true });
    try {
      const mCount = db.prepare('SELECT COUNT(*) AS c FROM models').get()?.c || 0;
      const pCount = db.prepare('SELECT COUNT(*) AS c FROM parts').get()?.c || 0;
      const fCount = db.prepare('SELECT COUNT(*) AS c FROM model_part_fitments').get()?.c || 0;
      const qCheck = db.prepare('PRAGMA quick_check').get()?.quick_check;
      return mCount >= 450 && pCount >= 18480 && fCount >= 175000 && qCheck === 'ok';
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}

function readCanonicalDatabase() {
  return JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
}

function readCanonicalManifest(database) {
  if (fs.existsSync(manifestPath)) {
    return JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  }

  const models = Array.isArray(database.models) ? database.models : [];
  return {
    generated_at: new Date().toISOString(),
    modelCount: models.length,
    primarySourceLinkedModels: models.filter((model) => model?.data_status === 'PRIMARY_SOURCE_LINKED').length,
    primarySourcePendingModels: models.filter((model) => model?.data_status === 'PRIMARY_SOURCE_PENDING').length
  };
}

function readShardFile(filePath) {
  if (!fs.existsSync(filePath)) return [];
  if (filePath.endsWith('.gz')) {
    const raw = fs.readFileSync(filePath);
    const unzipped = zlib.gunzipSync(raw).toString('utf8');
    if (filePath.includes('.jsonl')) {
      const items = [];
      const lines = unzipped.split('\n');
      let lineNum = 0;
      for (const line of lines) {
        lineNum++;
        const trimmed = line.trim();
        if (trimmed) {
          try {
            items.push(JSON.parse(trimmed));
          } catch (err) {
            throw new Error(`Failed to parse JSONL in ${filePath} at line ${lineNum}: ${err.message}`);
          }
        }
      }
      return items;
    } else {
      const parsed = JSON.parse(unzipped);
      return Array.isArray(parsed.items) ? parsed.items : (Array.isArray(parsed.fitments) ? parsed.fitments : (Array.isArray(parsed.observations) ? parsed.observations : []));
    }
  } else {
    const content = fs.readFileSync(filePath, 'utf8');
    if (filePath.endsWith('.jsonl')) {
      const items = [];
      const lines = content.split('\n');
      let lineNum = 0;
      for (const line of lines) {
        lineNum++;
        const trimmed = line.trim();
        if (trimmed) {
          try {
            items.push(JSON.parse(trimmed));
          } catch (err) {
            throw new Error(`Failed to parse JSONL in ${filePath} at line ${lineNum}: ${err.message}`);
          }
        }
      }
      return items;
    }
    const doc = JSON.parse(content);
    return Array.isArray(doc.items) ? doc.items : (Array.isArray(doc.fitments) ? doc.fitments : (Array.isArray(doc.observations) ? doc.observations : []));
  }
}

function loadFitmentsList(dir) {
  const fitmentsPath = path.join(dir, 'model_part_fitments.json');
  if (!fs.existsSync(fitmentsPath)) return [];
  const doc = JSON.parse(fs.readFileSync(fitmentsPath, 'utf8'));
  if (Array.isArray(doc.fitments)) return doc.fitments;
  if (Array.isArray(doc.shard_files)) {
    const all = [];
    for (const sFile of doc.shard_files) {
      const sPath = path.join(dir, sFile);
      all.push(...readShardFile(sPath));
    }
    return all;
  }
  return [];
}

function loadEvidenceList(dir) {
  const evidencePath = path.join(dir, 'part_fitment_evidence.json');
  if (!fs.existsSync(evidencePath)) return [];
  const doc = JSON.parse(fs.readFileSync(evidencePath, 'utf8'));
  const all = [];
  if (Array.isArray(doc.observations)) {
    all.push(...doc.observations);
  } else if (Array.isArray(doc.shard_files)) {
    for (const sFile of doc.shard_files) {
      const sPath = path.join(dir, sFile);
      all.push(...readShardFile(sPath));
    }
  }

  // Load Phase 54F-A accepted canonical evidence if available
  const p54fObsPath = path.join(dir, 'harvest', 'phase54f', 'accepted_evidence.jsonl');
  if (fs.existsSync(p54fObsPath)) {
    const p54fObs = readShardFile(p54fObsPath);
    const existingIds = new Set(all.map(o => o.evidence_id));
    for (const obs of p54fObs) {
      if (obs && obs.evidence_id && !existingIds.has(obs.evidence_id)) {
        existingIds.add(obs.evidence_id);
        all.push(obs);
      }
    }
  }

  return all;
}

function recreateSqliteDatabase(database) {
  if (fs.existsSync(dbPath)) {
    try {
      fs.unlinkSync(dbPath);
    } catch (error) {
      if (error && error.code === 'EBUSY') {
        console.warn('SQLite database is currently locked; skipping derived export. Canonical JSON remains authoritative.');
        return false;
      }
      throw error;
    }
  }

  if (Database) {
    const db = new Database(dbPath);
    // Phase 131A: rebuild is a pure derived export from canonical JSON. Bulk
    // load into non-journaled tables, then switch back to WAL before closing.
    db.pragma('journal_mode = OFF');
    db.pragma('synchronous = OFF');
    db.pragma('temp_store = MEMORY');
    db.pragma('cache_size = -65536');

    db.exec(`
      CREATE TABLE plants (
        plant_code CHAR(1) PRIMARY KEY,
        country_code VARCHAR(2) NOT NULL,
        country_name VARCHAR(100) NOT NULL,
        plant_location VARCHAR(150) NOT NULL,
        notes TEXT
      );

      CREATE TABLE models (
        id VARCHAR(50) PRIMARY KEY,
        slug VARCHAR(100) NOT NULL,
        category_slug VARCHAR(100) NOT NULL DEFAULT 'kettingzagen',
        series_code VARCHAR(10),
        model_name VARCHAR(100) NOT NULL,
        category VARCHAR(50) NOT NULL,
        fuel_type VARCHAR(30),
        fuel_type_label VARCHAR(50),
        displacement_cc NUMERIC(5,1),
        power_kw NUMERIC(4,2),
        power_hp NUMERIC(4,2),
        weight_kg NUMERIC(4,2),
        spark_plug VARCHAR(100),
        electrode_gap_mm NUMERIC(3,2),
        carb_h_setting VARCHAR(50),
        carb_l_setting VARCHAR(50),
        carb_la_setting VARCHAR(50),
        chain_pitch VARCHAR(20),
        chain_gauge_mm NUMERIC(4,2),
        oil_mix_ratio VARCHAR(20),
        battery_system VARCHAR(100),
        voltage_v INTEGER,
        is_discontinued BOOLEAN DEFAULT FALSE,
        data_confidence VARCHAR(20) DEFAULT 'LOW',
        production_confidence VARCHAR(20) DEFAULT 'UNKNOWN',
        specs_verified BOOLEAN DEFAULT FALSE,
        data_source VARCHAR(200),
        data_status VARCHAR(40),
        source_document_number VARCHAR(40),
        source_label VARCHAR(200)
      );

      CREATE TABLE IF NOT EXISTS model_serial_ranges (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        model_id VARCHAR(50),
        plant_code CHAR(1) NOT NULL,
        serial_start BIGINT NOT NULL,
        serial_end BIGINT NOT NULL,
        year_start INT NOT NULL,
        year_end INT,
        generation_name VARCHAR(100) NOT NULL,
        technical_changes TEXT,
        confidence_level VARCHAR(20) DEFAULT 'LOW',
        range_evidence_class VARCHAR(50),
        range_semantic_level VARCHAR(50),
        range_display_name VARCHAR(100),
        candidate_model_ids TEXT,
        FOREIGN KEY (model_id) REFERENCES models(id)
      );

      CREATE TABLE IF NOT EXISTS official_serial_anchors (
        serial_number VARCHAR(20) PRIMARY KEY,
        model_name VARCHAR(100) NOT NULL,
        canonical_model_id VARCHAR(50),
        category VARCHAR(50),
        drive_type VARCHAR(50),
        material_number VARCHAR(100),
        canonical_model_mapping VARCHAR(60),
        official_base_model VARCHAR(100),
        variant VARCHAR(100),
        variant_unconfirmed BOOLEAN DEFAULT FALSE,
        source VARCHAR(50) NOT NULL,
        source_url TEXT,
        verification_date VARCHAR(30),
        verification_method TEXT,
        evidence_type VARCHAR(50),
        verification_status VARCHAR(50) NOT NULL
      );

      CREATE TABLE IF NOT EXISTS official_serial_input_aliases (
        input_serial VARCHAR(20) PRIMARY KEY,
        official_serial_number VARCHAR(20) NOT NULL,
        alias_type VARCHAR(50) NOT NULL,
        source VARCHAR(50) NOT NULL,
        source_url TEXT,
        verification_date VARCHAR(30),
        verification_status VARCHAR(50) NOT NULL,
        generic_zero_prefix_rule_allowed BOOLEAN DEFAULT FALSE,
        FOREIGN KEY (official_serial_number) REFERENCES official_serial_anchors(serial_number)
      );

      CREATE TABLE IF NOT EXISTS official_serial_ranges (
        range_id VARCHAR(60) PRIMARY KEY,
        canonical_model_id VARCHAR(80),
        canonical_model_linked BOOLEAN DEFAULT FALSE,
        canonical_model_mapping VARCHAR(60),
        canonical_model_name VARCHAR(100),
        official_model_name VARCHAR(100) NOT NULL,
        official_base_model VARCHAR(100),
        variant VARCHAR(100),
        variant_unconfirmed BOOLEAN DEFAULT FALSE,
        material_number VARCHAR(100),
        category VARCHAR(80),
        source_category VARCHAR(100),
        serial_start CHAR(9) NOT NULL,
        serial_end CHAR(9) NOT NULL,
        serial_start_num BIGINT NOT NULL,
        serial_end_num BIGINT NOT NULL,
        serial_count INTEGER NOT NULL,
        anchor_serial CHAR(9),
        positive_control_points INTEGER DEFAULT 0,
        positive_control_serials TEXT,
        boundary_method VARCHAR(100),
        evidence_status VARCHAR(60) NOT NULL,
        evidence_level VARCHAR(60) NOT NULL,
        source VARCHAR(80),
        source_url TEXT,
        source_batch VARCHAR(60),
        evidence_date VARCHAR(30),
        individual_official_verification BOOLEAN DEFAULT FALSE,
        suggestion_only BOOLEAN DEFAULT TRUE,
        conflict_flags TEXT
      );

      CREATE TABLE IF NOT EXISTS official_serial_range_conflicts (
        conflict_id VARCHAR(100) PRIMARY KEY,
        conflict_type VARCHAR(60),
        request_label VARCHAR(150),
        models TEXT,
        candidate_serial_start CHAR(9),
        candidate_serial_end CHAR(9),
        conflicting_serials_count INTEGER DEFAULT 0,
        conflicting_positive_serials TEXT,
        retained_model VARCHAR(100),
        resolution VARCHAR(100),
        status VARCHAR(40),
        residual_conflicts INTEGER DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS parts (
        part_number VARCHAR(20) PRIMARY KEY,
        part_number_display VARCHAR(30),
        part_name TEXT,
        part_name_normalized TEXT,
        source_count INTEGER,
        sources TEXT
      );

      CREATE TABLE IF NOT EXISTS model_part_fitments (
        fitment_id VARCHAR(150) PRIMARY KEY,
        part_number VARCHAR(20) NOT NULL,
        canonical_model_id VARCHAR(50) NOT NULL,
        variant_key VARCHAR(50) NOT NULL,
        configuration_key VARCHAR(100),
        configuration_name VARCHAR(150),
        fitment_scope VARCHAR(50) NOT NULL DEFAULT 'BASE_MODEL_CONFIRMED',
        section_key VARCHAR(100) NOT NULL,
        section_name VARCHAR(150) NOT NULL,
        diagram_position VARCHAR(50),
        quantity INTEGER DEFAULT 1,
        notes TEXT,
        variant_condition TEXT,
        serial_condition TEXT,
        superseded_by VARCHAR(20),
        source_id VARCHAR(50) NOT NULL,
        source_url TEXT,
        source_evidence_status VARCHAR(50)
      );

      CREATE TABLE IF NOT EXISTS part_fitment_evidence (
        evidence_id VARCHAR(150) PRIMARY KEY,
        part_number VARCHAR(20) NOT NULL,
        canonical_model_id VARCHAR(50) NOT NULL,
        variant_key VARCHAR(50) NOT NULL,
        configuration_key VARCHAR(100),
        configuration_name VARCHAR(150),
        fitment_scope VARCHAR(50) NOT NULL,
        section_key VARCHAR(100) NOT NULL,
        section_name VARCHAR(150) NOT NULL,
        section_attribution_status VARCHAR(50),
        diagram_position VARCHAR(50),
        source_id VARCHAR(50) NOT NULL,
        source_url TEXT,
        requested_url TEXT,
        final_url TEXT,
        http_status INTEGER,
        source_response_sha256 VARCHAR(64),
        part_name_raw TEXT,
        quantity INTEGER DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS parts_sources (
        source_id VARCHAR(50) PRIMARY KEY,
        source_name VARCHAR(150) NOT NULL,
        source_type VARCHAR(50) NOT NULL,
        source_url TEXT,
        authority_level VARCHAR(50) NOT NULL
      );

      CREATE TABLE IF NOT EXISTS parts_conflicts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conflict_id VARCHAR(100),
        part_number VARCHAR(20) NOT NULL,
        conflict_type VARCHAR(50) NOT NULL,
        source_a VARCHAR(50),
        value_a TEXT,
        source_b VARCHAR(50),
        value_b TEXT,
        status VARCHAR(50)
      );

      CREATE TABLE IF NOT EXISTS parts_model_variants (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        canonical_model_id VARCHAR(50) NOT NULL,
        base_model_name VARCHAR(100) NOT NULL,
        variant_key VARCHAR(50) NOT NULL,
        variant_name VARCHAR(100) NOT NULL,
        source_model_name VARCHAR(100),
        source_id VARCHAR(50),
        source_url TEXT
      );

      CREATE TABLE IF NOT EXISTS parts_model_configurations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        canonical_model_id VARCHAR(50) NOT NULL,
        variant_key VARCHAR(50) NOT NULL,
        configuration_key VARCHAR(100) NOT NULL,
        configuration_name VARCHAR(150) NOT NULL,
        source_model_name VARCHAR(150),
        source_url TEXT,
        source_product_id VARCHAR(50)
      );

      CREATE TABLE IF NOT EXISTS model_part_fitment_section_contexts (
        context_id VARCHAR(150) PRIMARY KEY,
        fitment_id VARCHAR(150) NOT NULL,
        canonical_model_id VARCHAR(50) NOT NULL,
        part_number VARCHAR(20) NOT NULL,
        fitment_scope VARCHAR(50) NOT NULL DEFAULT 'BASE_MODEL_CONFIRMED',
        variant_key VARCHAR(50) NOT NULL DEFAULT 'standard',
        configuration_key VARCHAR(100),
        section_key VARCHAR(100) NOT NULL,
        section_name VARCHAR(150) NOT NULL,
        section_key_raw VARCHAR(100),
        section_name_raw VARCHAR(150),
        diagram_position VARCHAR(50),
        diagram_position_raw VARCHAR(50),
        source_evidence_id VARCHAR(150) NOT NULL,
        source_id VARCHAR(50) NOT NULL,
        source_url TEXT,
        source_scope VARCHAR(50) NOT NULL DEFAULT 'MODEL_LEVEL_ONLY',
        section_context_status VARCHAR(50) NOT NULL DEFAULT 'SOURCE_OBSERVED_MULTI_CONTEXT',
        provenance_hash VARCHAR(64) NOT NULL
      );

      CREATE TABLE IF NOT EXISTS part_fitment_scope_resolutions (
        resolution_id VARCHAR(150) PRIMARY KEY,
        source_evidence_id VARCHAR(150) UNIQUE NOT NULL,
        resolved_fitment_id VARCHAR(150) NOT NULL,
        resolved_scope_type VARCHAR(50) NOT NULL,
        resolved_variant_key VARCHAR(50),
        resolved_configuration_key VARCHAR(100),
        resolution_status VARCHAR(100) NOT NULL,
        provenance_hash VARCHAR(64) NOT NULL
      );

      CREATE TABLE IF NOT EXISTS analytics_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id VARCHAR(64),
        event_type VARCHAR(50) NOT NULL,
        model_slug VARCHAR(100),
        page_path VARCHAR(200),
        metadata_json TEXT,
        is_test BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    const plantStmt = db.prepare(`INSERT INTO plants VALUES (?, ?, ?, ?, ?)`);
    const modelStmt = db.prepare(`INSERT INTO models VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const rangeStmt = db.prepare(`INSERT INTO model_serial_ranges (model_id, plant_code, serial_start, serial_end, year_start, year_end, generation_name, technical_changes, confidence_level, range_evidence_class, range_semantic_level, range_display_name, candidate_model_ids) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const anchorStmt = db.prepare(`INSERT INTO official_serial_anchors VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const aliasStmt = db.prepare(`INSERT INTO official_serial_input_aliases VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    const officialRangeStmt = db.prepare(`INSERT INTO official_serial_ranges (range_id, canonical_model_id, canonical_model_linked, canonical_model_mapping, canonical_model_name, official_model_name, official_base_model, variant, variant_unconfirmed, material_number, category, source_category, serial_start, serial_end, serial_start_num, serial_end_num, serial_count, anchor_serial, positive_control_points, positive_control_serials, boundary_method, evidence_status, evidence_level, source, source_url, source_batch, evidence_date, individual_official_verification, suggestion_only, conflict_flags) VALUES (${Array(30).fill('?').join(', ')})`);
    const officialRangeConflictStmt = db.prepare(`INSERT INTO official_serial_range_conflicts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

    const insertAllBase = db.transaction(() => {
      for (const plant of database.plants || []) {
        plantStmt.run(plant.plant_code, plant.country_code, plant.country_name, plant.plant_location, plant.notes || null);
      }
      for (const model of database.models || []) {
        const provenance = model.provenance || {};
        modelStmt.run(
          model.id, model.slug, model.category_slug || 'UNKNOWN', model.series_code || null, model.model_name,
          model.category || 'Onbekend', model.fuel_type || null, model.fuel_type_label || null, model.displacement_cc ?? null,
          model.power_kw ?? null, model.power_hp ?? null, model.weight_kg ?? null, model.spark_plug || null,
          model.electrode_gap_mm ?? null, model.carb_h_setting || null, model.carb_l_setting || null, model.carb_la_setting || null,
          model.chain_pitch || null, model.chain_gauge_mm ?? null, model.oil_mix_ratio || null, model.battery_system || null,
          model.voltage_v ?? null, model.is_discontinued ? 1 : 0, model.data_confidence || 'LOW', model.production_confidence || 'UNKNOWN',
          model.specs_verified ? 1 : 0, model.data_source || null, model.data_status || null, provenance.source_document_number || null,
          provenance.source_title || null
        );
      }
      for (const range of database.model_serial_ranges || []) {
        rangeStmt.run(
          range.model_id || null, range.plant_code, range.serial_start, range.serial_end, range.year_start, range.year_end ?? null,
          range.generation_name, range.technical_changes || null, range.confidence_level || 'LOW', range.range_evidence_class || null,
          range.range_semantic_level || null, range.range_display_name || range.model_name || null,
          Array.isArray(range.candidate_model_ids) ? JSON.stringify(range.candidate_model_ids) : null
        );
      }

      const officialAnchorsPath = path.join(__dirname, 'official_serial_anchors.json');
      let officialAnchors = [];
      if (fs.existsSync(officialAnchorsPath)) {
        const parsedAnchors = JSON.parse(fs.readFileSync(officialAnchorsPath, 'utf8'));
        officialAnchors = Array.isArray(parsedAnchors.anchors) ? parsedAnchors.anchors : [];
      } else if (Array.isArray(database.official_serial_anchors)) {
        officialAnchors = database.official_serial_anchors;
      }
      for (const a of officialAnchors) {
        anchorStmt.run(
          a.serial_number,
          a.model_name,
          a.canonical_model_id || null,
          a.category || null,
          a.drive_type || null,
          a.material_number || null,
          a.canonical_model_mapping || null,
          a.official_base_model || null,
          a.variant || null,
          a.variant_unconfirmed ? 1 : 0,
          a.source,
          a.source_url || null,
          a.verification_date || a.verified_at || null,
          a.verification_method || null,
          a.evidence_type || null,
          a.verification_status
        );
      }

      const officialAliasesPath = path.join(__dirname, 'official_serial_input_aliases.json');
      let officialAliases = [];
      if (fs.existsSync(officialAliasesPath)) {
        const parsedAliases = JSON.parse(fs.readFileSync(officialAliasesPath, 'utf8'));
        officialAliases = Array.isArray(parsedAliases.aliases) ? parsedAliases.aliases : [];
      } else if (Array.isArray(database.official_serial_input_aliases)) {
        officialAliases = database.official_serial_input_aliases;
      }
      for (const a of officialAliases) {
        aliasStmt.run(a.input_serial, a.official_serial_number, a.alias_type, a.source, a.source_url || null, a.verification_date || null, a.verification_status, a.generic_zero_prefix_rule_allowed ? 1 : 0);
      }

      const officialRangesPath = path.join(__dirname, 'official_serial_ranges.json');
      let officialRangesDoc = null;
      if (fs.existsSync(officialRangesPath)) {
        officialRangesDoc = JSON.parse(fs.readFileSync(officialRangesPath, 'utf8'));
      } else if (Array.isArray(database.official_serial_ranges)) {
        officialRangesDoc = { ranges: database.official_serial_ranges, conflicts: [] };
      }
      const officialRangeRows = Array.isArray(officialRangesDoc?.ranges) ? officialRangesDoc.ranges : [];
      for (const r of officialRangeRows) {
        officialRangeStmt.run(
          r.range_id,
          r.canonical_model_id || null,
          r.canonical_model_linked ? 1 : 0,
          r.canonical_model_mapping || null,
          r.canonical_model_name || null,
          r.official_model_name,
          r.official_base_model || null,
          r.variant || null,
          r.variant_unconfirmed ? 1 : 0,
          r.material_number || null,
          r.category || null,
          r.source_category || null,
          String(r.serial_start),
          String(r.serial_end),
          Number(r.serial_start_num ?? r.serial_start),
          Number(r.serial_end_num ?? r.serial_end),
          Number(r.serial_count ?? (Number(r.serial_end) - Number(r.serial_start) + 1)),
          r.anchor_serial || null,
          Number(r.positive_control_points || 0),
          Array.isArray(r.positive_control_serials) ? JSON.stringify(r.positive_control_serials) : null,
          r.boundary_method || null,
          r.evidence_status || 'SUPPORTED_SERIAL_RANGE',
          r.evidence_level || 'LEVEL_B_SUPPORTED_SERIAL_RANGE',
          r.source || null,
          r.source_url || null,
          r.source_batch || null,
          r.evidence_date || null,
          r.individual_official_verification ? 1 : 0,
          r.suggestion_only === false ? 0 : 1,
          Array.isArray(r.conflict_flags) ? JSON.stringify(r.conflict_flags) : null
        );
      }
      const officialConflicts = Array.isArray(officialRangesDoc?.conflicts) ? officialRangesDoc.conflicts : [];
      for (const c of officialConflicts) {
        officialRangeConflictStmt.run(
          c.conflict_id,
          c.conflict_type || null,
          c.request_label || null,
          Array.isArray(c.models) ? JSON.stringify(c.models) : null,
          c.candidate_interval?.serial_start || null,
          c.candidate_interval?.serial_end || null,
          Number(c.conflicting_serials_count || 0),
          Array.isArray(c.conflicting_positive_serials) ? JSON.stringify(c.conflicting_positive_serials) : null,
          c.retained_model || null,
          c.resolution || null,
          c.status || null,
          Number(c.residual_conflicts || 0)
        );
      }
    });
    insertAllBase();

    // Parts Catalog
    const partsCatalogPath = path.join(__dirname, 'parts_catalog.json');
    if (fs.existsSync(partsCatalogPath)) {
      const partsData = JSON.parse(fs.readFileSync(partsCatalogPath, 'utf8'));
      const partsList = Array.isArray(partsData.parts) ? partsData.parts : [];
      const partStmt = db.prepare(`INSERT OR REPLACE INTO parts VALUES (?, ?, ?, ?, ?, ?)`);
      const insertParts = db.transaction(() => {
        for (const p of partsList) {
          partStmt.run(p.part_number, p.part_number_display || null, p.part_name || null, p.part_name_normalized || null, p.source_count || 1, Array.isArray(p.sources) ? JSON.stringify(p.sources) : null);
        }
      });
      insertParts();
    }

    // Model Part Fitments (Sharded or single file)
    const fitmentsList = loadFitmentsList(__dirname);
    if (fitmentsList.length > 0) {
      const supersessionsPath = path.join(__dirname, 'parts_supersessions.json');
      const safeFitmentSupersessions = new Map(); // key: `${part_number}::${canonical_model_id}`, val: to_part
      if (fs.existsSync(supersessionsPath)) {
        try {
          const superDoc = JSON.parse(fs.readFileSync(supersessionsPath, 'utf8'));
          if (Array.isArray(superDoc.relations)) {
            for (const rel of superDoc.relations) {
              // Only consider public-active, provenance-reconfirmed relations
              if (!rel.from_part || !rel.to_part || !rel.public_active) continue;
              // Never propagate if serial condition is present (SERIAL_SCOPED_RELATION_PROPAGATED_TO_UNCONDITIONAL_FITMENTS = 0)
              if (rel.scope?.serial_condition) continue;
              // If model-scoped without serial condition, map only to explicitly included models
              if (Array.isArray(rel.scope?.model_ids) && rel.scope.model_ids.length > 0) {
                for (const mId of rel.scope.model_ids) {
                  safeFitmentSupersessions.set(`${rel.from_part}::${mId}`, rel.to_part);
                }
              } else if (rel.applicability === 'GLOBAL_EXPLICIT') {
                safeFitmentSupersessions.set(rel.from_part, rel.to_part);
              }
            }
          }
        } catch (e) {}
      }

      // Phase 54F-A candidate section enrichment
      const sectionEnrichmentPath = path.join(__dirname, 'parts_section_enrichment.json');
      const sectionEnrichmentMap = new Map();
      if (fs.existsSync(sectionEnrichmentPath)) {
        try {
          const enrichDoc = JSON.parse(fs.readFileSync(sectionEnrichmentPath, 'utf8'));
          if (Array.isArray(enrichDoc.enrichments)) {
            for (const e of enrichDoc.enrichments) {
              if (e.fitment_id) {
                sectionEnrichmentMap.set(e.fitment_id, e);
              }
              if (e.canonical_model_id && e.part_number) {
                sectionEnrichmentMap.set(`${e.part_number}::${e.canonical_model_id}`, e);
              }
            }
          }
        } catch (err) {}
      }

      const fitStmt = db.prepare(`INSERT OR REPLACE INTO model_part_fitments VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      const insertFitments = db.transaction(() => {
        for (const f of fitmentsList) {
          const scopedKey = `${f.part_number}::${f.canonical_model_id}`;
          const supersededBy = f.superseded_by || safeFitmentSupersessions.get(scopedKey) || (safeFitmentSupersessions.has(f.part_number) ? safeFitmentSupersessions.get(f.part_number) : null);

          let sectionKey = f.section_key;
          let sectionName = f.section_name;
          if (sectionName === 'Unresolved Diagram Section') {
            // Phase 54F-A-R1: EXACT_FITMENT_ID_ONLY lookup mode (no scopedKey fallback)
            const enriched = sectionEnrichmentMap.get(f.fitment_id);
            if (enriched && enriched.section_name) {
              sectionKey = enriched.section_key;
              sectionName = enriched.section_name;
            }
          }

          fitStmt.run(
            f.fitment_id, f.part_number, f.canonical_model_id, f.variant_key, f.configuration_key || null, f.configuration_name || null,
            f.fitment_scope || 'BASE_MODEL_CONFIRMED', sectionKey, sectionName, f.diagram_position || null, f.quantity ?? 1,
            f.notes || null, f.variant_condition || null, f.serial_condition || null, supersededBy, f.source_id,
            f.source_url || null, f.source_evidence_status || 'SINGLE_STRUCTURED_PARTS_SOURCE'
          );
        }
      });
      insertFitments();
    }

    // Part Fitment Evidence (Sharded or single file)
    const obsList = loadEvidenceList(__dirname);
    if (obsList.length > 0) {
      const obsStmt = db.prepare(`INSERT OR REPLACE INTO part_fitment_evidence VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      const insertEvidence = db.transaction(() => {
        for (const o of obsList) {
          obsStmt.run(
            o.evidence_id, o.part_number, o.canonical_model_id, o.variant_key || 'standard', o.configuration_key || null, o.configuration_name || null,
            o.fitment_scope, o.section_key, o.section_name, o.section_attribution_status || null, o.diagram_position || null,
            o.source_id, o.source_url || null, o.requested_url || null, o.final_url || null,
            o.http_status || 200, o.source_response_sha256 || null, o.part_name_raw || null, o.quantity ?? 1
          );
        }
      });
      insertEvidence();
    }

    // Sources
    const sourcesPath = path.join(__dirname, 'parts_sources.json');
    if (fs.existsSync(sourcesPath)) {
      const sourcesData = JSON.parse(fs.readFileSync(sourcesPath, 'utf8'));
      const sourcesList = Array.isArray(sourcesData.sources) ? sourcesData.sources : [];
      const srcStmt = db.prepare(`INSERT INTO parts_sources VALUES (?, ?, ?, ?, ?)`);
      const insertSources = db.transaction(() => {
        for (const s of sourcesList) {
          srcStmt.run(s.source_id, s.source_name, s.source_type, s.source_url || null, s.authority_level);
        }
      });
      insertSources();
    }

    // Conflicts
    const conflictsPath = path.join(__dirname, 'parts_conflicts.json');
    if (fs.existsSync(conflictsPath)) {
      const conflictsData = JSON.parse(fs.readFileSync(conflictsPath, 'utf8'));
      const conflictsList = Array.isArray(conflictsData.conflicts) ? conflictsData.conflicts : [];
      const confStmt = db.prepare(`INSERT INTO parts_conflicts (conflict_id, part_number, conflict_type, source_a, value_a, source_b, value_b, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
      const insertConflicts = db.transaction(() => {
        for (const c of conflictsList) {
          confStmt.run(c.conflict_id || null, c.part_number, c.conflict_type, c.source_a || null, c.value_a || null, c.source_b || null, c.value_b || null, c.status || 'REVIEW_REQUIRED');
        }
      });
      insertConflicts();
    }

    // Variants
    const variantsPath = path.join(__dirname, 'parts_model_variants.json');
    if (fs.existsSync(variantsPath)) {
      const variantsData = JSON.parse(fs.readFileSync(variantsPath, 'utf8'));
      const variantsList = Array.isArray(variantsData.variants) ? variantsData.variants : [];
      const varStmt = db.prepare(`INSERT INTO parts_model_variants (canonical_model_id, base_model_name, variant_key, variant_name, source_model_name, source_id, source_url) VALUES (?, ?, ?, ?, ?, ?, ?)`);
      const insertVariants = db.transaction(() => {
        for (const v of variantsList) {
          varStmt.run(v.canonical_model_id, v.base_model_name, v.variant_key, v.variant_name, v.source_model_name || null, v.source_id || null, v.source_url || null);
        }
      });
      insertVariants();
    }

    // Configurations
    const configsPath = path.join(__dirname, 'parts_model_configurations.json');
    if (fs.existsSync(configsPath)) {
      const configsData = JSON.parse(fs.readFileSync(configsPath, 'utf8'));
      const configsList = Array.isArray(configsData.configurations) ? configsData.configurations : [];
      const cfgStmt = db.prepare(`INSERT INTO parts_model_configurations (canonical_model_id, variant_key, configuration_key, configuration_name, source_model_name, source_url, source_product_id) VALUES (?, ?, ?, ?, ?, ?, ?)`);
      const insertConfigs = db.transaction(() => {
        for (const c of configsList) {
          cfgStmt.run(c.canonical_model_id, c.variant_key, c.configuration_key, c.configuration_name, c.source_model_name || null, c.source_url || null, c.source_product_id || null);
        }
      });
      insertConfigs();
    }

    // Section Contexts (Additive relation for multi-section fitments)
    const contextsPath = path.join(__dirname, 'model_part_fitment_section_contexts.json');
    if (fs.existsSync(contextsPath)) {
      const contextsData = JSON.parse(fs.readFileSync(contextsPath, 'utf8'));
      const contextsList = Array.isArray(contextsData.contexts) ? contextsData.contexts : [];
      const ctxStmt = db.prepare(`INSERT OR REPLACE INTO model_part_fitment_section_contexts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      const insertContexts = db.transaction(() => {
        for (const c of contextsList) {
          ctxStmt.run(
            c.context_id, c.fitment_id, c.canonical_model_id, c.part_number,
            c.fitment_scope || 'BASE_MODEL_CONFIRMED', c.variant_key || 'standard', c.configuration_key || null,
            c.section_key, c.section_name, c.section_key_raw || null, c.section_name_raw || null,
            c.diagram_position || null, c.diagram_position_raw || null,
            c.source_evidence_id, c.source_id, c.source_url || null,
            c.source_scope || 'MODEL_LEVEL_ONLY', c.section_context_status || 'SOURCE_OBSERVED_MULTI_CONTEXT',
            c.provenance_hash
          );
        }
      });
      insertContexts();
    }

    // Scope Resolutions (Additive relation for variant & configuration resolved fitments)
    const scopeResPath = path.join(__dirname, 'part_fitment_scope_resolutions.json');
    if (fs.existsSync(scopeResPath)) {
      const scopeResData = JSON.parse(fs.readFileSync(scopeResPath, 'utf8'));
      const scopeResList = Array.isArray(scopeResData.resolutions) ? scopeResData.resolutions : [];
      const resStmt = db.prepare(`INSERT OR REPLACE INTO part_fitment_scope_resolutions VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
      const insertScopeRes = db.transaction(() => {
        for (const r of scopeResList) {
          resStmt.run(
            r.resolution_id,
            r.source_evidence_id,
            r.resolved_fitment_id,
            r.resolved_scope_type,
            r.resolved_variant_key || null,
            r.resolved_configuration_key || null,
            r.resolution_status,
            r.provenance_hash
          );
        }
      });
      insertScopeRes();
    }

    // Phase 131A: build secondary indexes after all bulk inserts (much faster
    // than maintaining them per inserted fitment/evidence row).
    db.exec(`
      CREATE INDEX idx_serial_lookup ON model_serial_ranges (plant_code, serial_start, serial_end);
      CREATE INDEX IF NOT EXISTS idx_official_serial_ranges_lookup ON official_serial_ranges (serial_start_num, serial_end_num);
      CREATE INDEX IF NOT EXISTS idx_official_serial_ranges_model ON official_serial_ranges (canonical_model_id);
      CREATE INDEX IF NOT EXISTS idx_fitments_part ON model_part_fitments(part_number);
      CREATE INDEX IF NOT EXISTS idx_fitments_model ON model_part_fitments(canonical_model_id);
      CREATE INDEX IF NOT EXISTS idx_fitments_model_var_cfg ON model_part_fitments(canonical_model_id, variant_key, configuration_key);
      CREATE INDEX IF NOT EXISTS idx_evidence_part ON part_fitment_evidence(part_number);
      CREATE INDEX IF NOT EXISTS idx_evidence_model ON part_fitment_evidence(canonical_model_id);
      CREATE INDEX IF NOT EXISTS idx_evidence_model_var_cfg ON part_fitment_evidence(canonical_model_id, variant_key, configuration_key);
      CREATE INDEX IF NOT EXISTS idx_configs_lookup ON parts_model_configurations(canonical_model_id, variant_key, configuration_key);
      CREATE INDEX IF NOT EXISTS idx_section_contexts_fitment ON model_part_fitment_section_contexts(fitment_id);
      CREATE INDEX IF NOT EXISTS idx_section_contexts_model_part ON model_part_fitment_section_contexts(canonical_model_id, part_number);
      CREATE INDEX IF NOT EXISTS idx_section_contexts_section ON model_part_fitment_section_contexts(section_key);
      CREATE INDEX IF NOT EXISTS idx_scope_res_fitment ON part_fitment_scope_resolutions(resolved_fitment_id);
      CREATE INDEX IF NOT EXISTS idx_scope_res_source ON part_fitment_scope_resolutions(source_evidence_id);
      CREATE INDEX idx_analytics_event_type ON analytics_events(event_type);
      CREATE INDEX idx_analytics_created ON analytics_events(created_at);
      ANALYZE;
    `);
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.pragma('wal_checkpoint(TRUNCATE)');

    db.close();
    return true;
  }

  return false;
}

function seedDatabase(options = {}) {
  const force = Boolean(options.force || process.argv.includes('--force') || process.env.FORCE_SEED === '1');
  if (!force && process.env.SKIP_POSTINSTALL_SEED === '1') {
    console.log('SQLite rebuild skipped (SKIP_POSTINSTALL_SEED=1).');
    return;
  }

  const inputsHash = computeSeedInputsHash();
  if (!force && isDatabaseUpToDate(inputsHash)) {
    console.log('SQLite database up-to-date (SHA-256 hash verified) at', dbPath);
    return;
  }

  const database = readCanonicalDatabase();
  const manifest = readCanonicalManifest(database);
  const sqliteWritten = recreateSqliteDatabase(database);

  console.log('Canonical database loaded from', jsonPath);
  console.log('Canonical manifest:', {
    generated_at: manifest.generated_at,
    modelCount: manifest.model_count ?? manifest.modelCount,
    primarySourceLinkedModels: manifest.primary_source_linked_models ?? manifest.primarySourceLinkedModels,
    primarySourcePendingModels: manifest.primary_source_pending_models ?? manifest.primarySourcePendingModels
  });

  if (sqliteWritten) {
    try {
      const st = fs.statSync(dbPath);
      fs.writeFileSync(stampPath, JSON.stringify({
        inputs_hash: inputsHash,
        db_size: st.size,
        db_mtime_ms: st.mtimeMs,
        seeded_at: new Date().toISOString()
      }, null, 2) + '\n', 'utf8');
    } catch {}
    console.log('SQLite database rebuilt from canonical JSON at', dbPath);
  } else {
    console.log('SQLite export skipped; canonical JSON remains the source of truth.');
  }
}

if (require.main === module) {
  seedDatabase();
}

module.exports = { seedDatabase, loadFitmentsList, loadEvidenceList };
