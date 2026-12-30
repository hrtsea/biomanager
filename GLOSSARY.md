# BioManager's words

The words a lab uses in BioManager, as the app means them. Where one word
could mean two things, this file picks one meaning, and the code, the pages
and the guide follow it.

## The mouse colony

**Cage**:
A mouse cage, with an owner, a place on a rack and a purpose.
_Avoid_: box, housing (in the colony; "housing" is the any-organism word)

**Purpose**:
What a cage or tank is for, one word from the lab's own list.
_Avoid_: type, status

**Breeding** (cage):
A mating cage, mating now. The only cage with **Litter born**, **Genotyping** and **Wean**; its litters are its pups.
_Avoid_: mating cage (as a purpose), breeder cage

**Breeder** (cage):
The lab's breeding stock: mice kept to be bred. Each person keeps part of it, so a Breeder cage starts shared with the lab, and anyone may **Pick** from it.
_Avoid_: stock, breeding stock cage, Breeding

**Experiment** (cage):
A cage of mice in an experiment.
_Avoid_: Exp, Experiments

**Active**:
A cage that holds living mice, and nothing more. An empty cage is simply not active.
_Avoid_: in use, retired (as the opposite)

**Retire**:
To take an empty cage out of its rack and clear its purpose. An action, not a purpose.
_Avoid_: Retired (as a purpose)

**Pick**:
To take a mouse from a Breeder cage into your own name, to set up a mating.
_Avoid_: claim, take

**Litter**:
The pups born together in a Breeding cage.
_Avoid_: cohort (in the colony; "cohort" is the any-organism word)

## Zebrafish

**Tank**:
A zebrafish tank, holding a group of fish with a headcount or named individuals.
_Avoid_: cage

**Breeder** (tank):
The lab's breeding stock of fish, shared with the lab as a mouse Breeder cage is.
_Avoid_: breeding tank (it meant this before; for mice "Breeding" means mating)

**Mating** (tank):
A tank being crossed now, set up from a male and a female tank, until it is marked **Returned** and its fish go back.
_Avoid_: breeding tank, cross tank

**Stock** (tank):
A tank keeping a line's fish; a new tank's purpose unless you choose another. A purpose for tanks only: a mouse cage has no Stock purpose.
_Avoid_: holding

**Clutch**:
The eggs from one fertilisation, recorded against its cross.
_Avoid_: litter, batch

## Who may change what

**Owner**:
The lab member a record belongs to, who may edit it, share it or give it away.
_Avoid_: creator, user

**Shared**:
A record the whole lab (or one project group) may edit, while it stays its owner's to give away.
_Avoid_: public, common (for cages and tanks)

**Lab common**:
A plasmid or inventory item the whole lab may edit: Shared, in those databases' words.
_Avoid_: public

**Project group**:
Some of the lab working on one project, who can be given what is shared with them.
_Avoid_: team, subgroup

## Keeping work together

**Project**:
A piece of the lab's work (a grant, a paper, a line of work) that holds folders and, through them, experiments. The lab's, not one person's: anyone may make one. Not who may see what; that is a **Project group**.
_Avoid_: study, programme, group (for this)

**Folder** (of a project):
A place in a project, named as the lab likes (an aim, a pilot, a paper's figures); folders hold folders. Each experiment is in exactly one folder or project, or in none.
_Avoid_: aim, sub-project, category

## FormLab (the `fl_` domain)

The formulation and quality records live in `fl_` tables, gated by
`BIOMANAGER_MODULES`. Their words are close to BioManager's, so each one
names the side it belongs to; mixing them across a page is a bug.

**Formulation** (`fl_formulation`):
A recipe of ingredients and sub-formulations, with an immutable
**Version snapshot** (`fl_formula_version`) on every save and a rolled-up
cost. Not a BioManager **Experiment** or an inventory mixture.
_Avoid_: recipe, formula (when naming the record)

**Composition** (`fl_composition`):
One row of a formulation: an ingredient or a sub-formulation, its amount,
unit and role. Nested sub-formulations are rows of the same table, never a
second kind of record.
_Avoid_: ingredient list, component row

**Ingredient** (`fl_ingredient`):
A raw material described once — CAS, hazards, compliance, price — with its
SDS/CoA documents in `DATA_DIR/fl/`. Not an inventory **Item** in a
database, even though a lot can draw stock from one.
_Avoid_: chemical, reagent (in this domain)

**Batch** (`fl_batch`):
A quantity made from one exact formulation version, with an append-only
stock movement ledger (`fl_stock_movement`). Not an upstream **Batch record**
for a lab operation, and not a **Litter**.
_Avoid_: lot (for the made quantity)

**Lot** (`fl_lot`):
A received batch of one ingredient, tracked through stock movements.
Different from the colony's **Litter** (eggs from one fertilisation) and from
a formulation **Batch**.
_Avoid_: batch (for the received material)

**Sample** (`fl_sample`):
A physical draw from a formulation batch, with a parent sample for derived
variants. Distinct from BioManager's upstream `samples` table and from a
mouse or organism sample; pages name which one they show.
_Avoid_: specimen, aliquot (as the record name)

**Test method** (`fl_test_method`) and **Reading** (`fl_measurement`):
A method defines the acceptance spec; one test result (`fl_test_result`)
holds the readings judged by that spec on the server. Not an upstream
**Experiment step** or **Reading**.
_Avoid_: assay (as the record name), measurement (as the record name)

**Column view** (`fl_views:*` settings):
One person's saved column set and order for a formlab list, distinct from
upstream sheet **Views** (`sheet-views.js`).
_Avoid_: view (without the domain when both are on the page)

**Source UID** (`source_uid`):
formlab's original record id, kept on every `fl_` row as the idempotency key
for the one-time import and reference remapping. Not the display **UID**
(`uid`, e.g. `FORM-007`).
_Avoid_: import id, external id
