"""Choose the boards of a blind trial by a rule fixed beforehand. importer/README.md states the rule.

  search FOLDER --after TIME --round NUMBER --retired BOARDS --practice PRACTICE
                                      fix the plan and save GitHub's answers. TIME is ISO 8601 with a time zone
  draw FOLDER                         fetch the random round
  screen FOLDER                       put the repositories in order, apply the mechanical filter and pin every survivor
  choose FOLDER --retired BOARDS --practice PRACTICE
                                      fill the cells, or say which texts and layouts to read first
  texts FOLDER                        fetch the readme and licence of each board that waits for a reader
  layouts FOLDER --retired BOARDS --practice PRACTICE
                                      fetch the layouts that the relative check waits for

BOARDS holds the packs of the earlier blind trial. PRACTICE holds boards.json of the practice round, which gives each
board's id, repository, url and sha256, and src/ID/board.kicad_pcb.gz. The reader writes FOLDER/texts.json:
  {"owner/repository": {"by": "reader", "reason": null, "why": "Readme shows an assembled board"}}
`reason` is null or one of the three in curate_rules.TEXT_REASONS. After the first layout is fetched, only new names
may be added. After the freeze, FOLDER/withdrawn.json may map a board to curate_rules.WITHDRAWAL, and `choose` fills
only its slot. Names are only ever added there.
"""

import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
import urllib.request

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
from blind_inputs import layout as read_layout
import curate_reader as reader
import curate_rules as rules

# The quicknet chain of drand.
CHAIN = "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971"
GENESIS, PERIOD = 1692803367, 3
# Each row is one operator. One answer from every operator is needed.
OPERATORS = (
    ("https://api.drand.sh", "https://api2.drand.sh", "https://api3.drand.sh"),
    ("https://drand.cloudflare.com",),
)
FIRST_YEAR = 2007
PAGE, REACH = 100, 1000
SEARCH_PAUSE = 2.1
RETRIES, WAIT = 70, 60
ANSWER_LIMIT = 64 * 1024**2
TEXT_LIMIT = 512 * 1024
RETIRED, PRACTISED = 30, 42
REPOSITORY = re.compile(r"(?:github|githubusercontent)\.com[/:]([A-Za-z0-9-]+/[A-Za-z0-9._-]+)")
OBJECT = re.compile(r"[0-9a-f]{40}")
# Tests hold invented repository names, which could be somebody's real ones.
TESTS = re.compile(r"(^|/)(tests?/|check_[^/]*\.py$|[^/]*\.test\.\w+$)")


class Gone(Exception):
    """GitHub no longer serves this."""


class TooLarge(ValueError):
    """A file is larger than its limit."""


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def save(path, value):
    """Write a record once. Its digest is what gets published."""
    raw = (json.dumps(value, indent=1, ensure_ascii=False) + "\n").encode()
    part = path.with_suffix(".part")
    with part.open("wb") as file:
        file.write(raw)
        file.flush()
        os.fsync(file.fileno())
    # A link refuses to replace a file, and a rename doesn't.
    os.link(part, path)
    part.unlink()
    print(f"{digest(raw)}  {path.name}")


def load(path, expected=None):
    raw = path.read_bytes()
    if expected and digest(raw) != expected:
        sys.exit(f"{path.name} differs from the digest that a later record or the plan gives")
    return json.loads(raw)


def object_id(raw):
    """Give a file's blob ID as Git calculates it."""
    return hashlib.sha1(b"blob %d\0" % len(raw) + raw).hexdigest()


def link(path):
    return digest(path.read_bytes())


def tools():
    """Digest every module that this step runs or reads with."""
    loaded = {Path(module.__file__) for module in list(sys.modules.values()) if getattr(module, "__file__", None)}
    names = {path.name for path in loaded if path.resolve().parent == TOOLS and not TESTS.search(path.name)}
    return {name: link(TOOLS / name) for name in sorted(names | {Path(__file__).name, "inventory.py"})}


def numbered(folder, kind):
    return [folder / f"{kind}-{n}.json" for n in range(1, len(list(folder.glob(f"{kind}-*.json"))) + 1)]


def records(folder):
    """Load every record so far. Stop if a tool or an earlier record differs from what the plan led to."""
    found = dict(plan=load(folder / "plan.json"))
    if found["plan"]["tools"] != tools():
        sys.exit("A tool differs from the plan. The plan holds only with the tools it names")
    chain = ("plan", "search", "draw", "line")
    for earlier, name in zip(chain, chain[1:]):
        if not (folder / f"{name}.json").exists():
            return found
        found[name] = load(folder / f"{name}.json")
        load(folder / f"{earlier}.json", found[name][earlier])
    for kind in ("texts", "selection"):
        previous = None
        found[kind] = []
        for path in numbered(folder, kind):
            record = load(path)
            load(folder / "line.json", record["line"])
            if record["previous"] != previous:
                sys.exit(f"{path.name} does not follow the record before it")
            previous = link(path)
            found[kind].append(record)
    for record in found["selection"]:
        if record["texts"] not in [link(path) for path in numbered(folder, "texts")]:
            sys.exit("A selection rests on texts that changed")
    return found


def only_added(name, before, after):
    """Refuse a file in which an earlier entry changed or went away."""
    if any(after.get(key) != value for key, value in before.items()):
        sys.exit(f"{name} may only gain entries")


def now():
    return datetime.now(UTC)


def moment(number):
    """Give the time of a round as GitHub writes times."""
    return datetime.fromtimestamp(round_time(number), UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


# GitHub


def github(path, limit=ANSWER_LIMIT, **query):
    """Ask GitHub through its own client, which keeps the login out of this script. Never reject on a passing fault."""
    command = ["gh", "api", "-X", "GET", path, *(f"--raw-field={key}={value}" for key, value in query.items())]
    for _ in range(RETRIES):
        with tempfile.TemporaryFile() as errors:
            # Outside a repository, so the client can't fill in the name of this one.
            with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=errors, cwd="/") as run:
                timer = threading.Timer(180, run.kill)
                timer.start()
                raw = run.stdout.read(limit + 1)
                if len(raw) > limit:
                    run.kill()
                run.wait()
                timer.cancel()
            errors.seek(0)
            fault = errors.read(4096).decode(errors="replace")
        if len(raw) > limit:
            raise TooLarge("GitHub's answer is too large")
        if run.returncode == 0:
            return json.loads(raw)
        if re.search(r"HTTP (404|409|410|451)|access blocked", fault):
            raise Gone(fault[-200:].strip())
        passing = re.search(r"rate limit|HTTP (5\d\d|429)|timeout|connection|EOF|reset", fault, re.I)
        if not passing and run.returncode > 0:
            sys.exit("GitHub refused: " + fault[-200:].strip())
        time.sleep(WAIT)
    sys.exit("GitHub kept failing. Run the step again to go on")


def blob(name, sha, limit):
    """Fetch by blob ID, so no path from the repository is ever used, and check that the bytes have that ID."""
    if not OBJECT.fullmatch(sha):
        raise ValueError("Bad blob ID")
    answer = github(f"repos/{name}/git/blobs/{sha}", limit=limit * 3 // 2 + 65536)
    raw = base64.b64decode(answer["content"])
    if len(raw) > limit:
        raise TooLarge("File is too large")
    if object_id(raw) != sha:
        raise ValueError("Bytes differ from their blob ID")
    return raw


# Random round


def round_time(number):
    return GENESIS + (number - 1) * PERIOD


def round_after(moment):
    """Give the first round published after a moment."""
    return max(int(moment - GENESIS) // PERIOD + 2, 1)


def web(url):
    request = urllib.request.Request(url, headers={"User-Agent": "curl/8"})
    with urllib.request.urlopen(request, timeout=20) as answer:
        return json.loads(answer.read(65536))


def agreed_round(number):
    """Take the value only if every operator gives the same one and it is the hash of its signature."""
    answers = {}
    for operator in OPERATORS:
        for host in operator * 2:
            try:
                answers[host] = web(f"{host}/{CHAIN}/public/{number}")
                break
            except (OSError, ValueError):
                continue
        else:
            sys.exit("An operator of drand did not answer. Try again")
    values = {(a["round"], a["randomness"], a["signature"]) for a in answers.values()}
    if len(values) != 1:
        sys.exit("The operators of drand disagree")
    found, value, signature = values.pop()
    if found != number or digest(bytes.fromhex(signature)) != value:
        sys.exit("The random value does not belong to its round or signature")
    return value, answers


# Search


def ask(pages, query, page):
    """Return one page of the search, from the saved copy if there is one."""
    path = pages / (digest(json.dumps([query, page]).encode()) + ".json.gz")
    if not path.exists():
        for _ in range(5):
            time.sleep(SEARCH_PAUSE)
            answer = github("search/repositories", q=query, per_page=PAGE, page=page)
            if any(item["private"] for item in answer["items"]):
                sys.exit("GitHub returned a private repository. Nothing was saved")
            if not answer["incomplete_results"]:
                break
        else:
            sys.exit("GitHub kept giving incomplete results. Run the step again to go on")
        part = path.with_suffix(".part")
        part.write_bytes(gzip.compress(json.dumps(answer).encode(), mtime=0))
        part.rename(path)
    return json.loads(gzip.decompress(path.read_bytes())), dict(file=path.name, sha256=digest(path.read_bytes()))


def collect(pages, group, term, first, last):
    """Search one stretch of creation dates, in halves if GitHub would cut its answer short."""
    query = f"kicad {term} in:name,description,topics,readme is:public fork:false"
    query += f" stars:>={rules.STARS} created:{first}..{last}"
    answer, page = ask(pages, query, 1)
    total = answer["total_count"]
    if total > REACH:
        if first == last:
            sys.exit("One day holds more results than GitHub shows")
        middle = first + (last - first) // 2
        return [
            *collect(pages, group, term, first, middle),
            *collect(pages, group, term, middle + timedelta(days=1), last),
        ]
    saved, names = [page], {item["full_name"] for item in answer["items"]}
    for number in range(2, -(-total // PAGE) + 1):
        answer, page = ask(pages, query, number)
        saved.append(page)
        names |= {item["full_name"] for item in answer["items"]}
    return [dict(group=group, query=query, total=total, shown=len(names), pages=saved)]


def announce(folder, number):
    """Print what must be public before the round. A second plan would let somebody pick the better draw."""
    print(f"\nPost this text where its time can be proved, before {moment(number)}:\n")
    print(f"  Blind trial of the board importer. Plan sha256 {link(folder / 'plan.json')}.")
    print(f"  The order comes from drand quicknet round {number}, due {moment(number)}.")
    if (folder / "search.json").exists():
        print(f"  Search sha256 {link(folder / 'search.json')}.")
    else:
        print("  The digest of the saved search follows before then.")
    print("  This plan is void only if no search digest is posted before that round.")
    print("  Only then may a new plan follow, with the reason published.\n")


def fix_plan(folder, after, number, old):
    """Save everything that could steer the choice, before anybody can know the round."""
    start = datetime.fromisoformat(after)
    if start.tzinfo is None:
        sys.exit("Give the time with its time zone")
    if number != round_after(start.timestamp()):
        sys.exit(f"The first round after that time is {round_after(start.timestamp())}")
    if now().timestamp() >= round_time(number):
        sys.exit("That round is already public. A plan needs a later one")
    fixed = dict(after=after, round=number, chain=CHAIN, tools=tools(), tracked=tracked(), old=old["fixed"])
    if (folder / "plan.json").exists():
        plan = load(folder / "plan.json")
        if changed := [key for key, value in fixed.items() if plan[key] != value]:
            sys.exit(f"This folder's plan has another {', '.join(changed)}")
        return plan
    excluded, owners = exclusions(old["repositories"])
    folder.mkdir(parents=True, exist_ok=True)
    plan = fixed | dict(lastYear=now().year, excluded=sorted(excluded), excludedOwners=sorted(owners))
    save(folder / "plan.json", plan)
    return plan


def search(folder, after, number, old):
    plan = fix_plan(folder, after, number, old)
    announce(folder, number)
    pages = folder / "pages"
    pages.mkdir(exist_ok=True)
    queries = []
    for group, terms in rules.GROUPS.items():
        for term in terms:
            for year in range(FIRST_YEAR, plan["lastYear"] + 1):
                queries += collect(pages, group, term, date(year, 1, 1), date(year, 12, 31))
    if now().timestamp() >= round_time(number):
        sys.exit("The round came out before the search was done, so this plan is void. Publish the reason with a new one")
    save(folder / "search.json", dict(plan=link(folder / "plan.json"), finished=now().isoformat(), queries=queries))
    print(f"{len(queries)} queries, {sum(q['total'] != q['shown'] for q in queries)} with a count that differs")
    announce(folder, number)


def found(folder, queries):
    """Yield each search hit with its subject group, after checking every saved page."""
    for query in queries:
        for page in query["pages"]:
            raw = (folder / "pages" / page["file"]).read_bytes()
            if digest(raw) != page["sha256"]:
                sys.exit("A saved search page changed")
            for item in json.loads(gzip.decompress(raw))["items"]:
                yield query["group"], item


def draw(folder):
    number = records(folder)["plan"]["round"]
    if now().timestamp() < round_time(number):
        sys.exit("The round is not out yet")
    value, answers = agreed_round(number)
    save(folder / "draw.json", dict(search=link(folder / "search.json"), round=number, value=value, answers=answers))


# Boards that may not return


def tracked_files():
    """Read every tracked file that may name a real repository."""
    listed = subprocess.run(
        ["git", "-C", TOOLS, "ls-files", "-z", "--full-name", ":/"], capture_output=True, check=True, text=True
    ).stdout.split("\0")
    return {path: (TOOLS.parent / path).read_bytes() for path in listed if path and not TESTS.search(path)}


def tracked():
    return {path: digest(raw) for path, raw in tracked_files().items()}


def named_repositories():
    return repositories("\n".join(raw.decode(errors="replace") for raw in tracked_files().values()))


def repositories(text):
    return {match.removesuffix(".git").rstrip(".").lower() for match in REPOSITORY.findall(text)}


def own_owner():
    origin = subprocess.run(["git", "-C", TOOLS, "remote", "get-url", "origin"], capture_output=True, text=True).stdout
    return next(iter(repositories(origin)), "/").split("/")[0]


def old_boards(retired, practice):
    """List every board that informed the importer, or was used in the earlier trial or the practice round."""
    layouts, texts = {}, {}
    for pack in sorted(path.parent for path in retired.glob("blind-*/reports/phase5b/source.json")):
        name, source = pack.parents[1].name, load(pack / "source.json")
        layouts[name], texts[name] = pack / "board.kicad_pcb.gz", f"{source['project']} {source['url']}"
    if len(layouts) != RETIRED:
        sys.exit(f"Expected {RETIRED} boards of the earlier trial, found {len(layouts)}")
    practised = load(practice / "boards.json")["boards"]
    for board in practised:
        name, path = f"practice-{board['id']}", practice / "src" / board["id"] / "board.kicad_pcb.gz"
        if digest(read_layout(path)) != board["sha256"]:
            sys.exit(f"The layout of {name} is not the one that its list names")
        layouts[name], texts[name] = path, f"https://github.com/{board['repository']} {board['url']}"
    if len(layouts) != RETIRED + PRACTISED:
        sys.exit(f"Expected {PRACTISED} different boards of the practice round, found {len(layouts) - RETIRED}")
    listed = {name: repositories(text) for name, text in texts.items()}
    if not all(listed.values()):
        sys.exit("An earlier board has no GitHub repository")
    for record in [*(TOOLS.parent / "boards").glob("*/trial.json"), *(TOOLS.parent / "boards").glob("*/pack.json")]:
        packed = record.with_name("board.kicad_pcb.gz")
        layouts[record.parent.name] = packed if packed.exists() else record.with_name("board.kicad_pcb")
    fixed = dict(
        counts=dict(earlierTrial=RETIRED, practiceRound=len(practised), all=len(layouts)),
        practiceList=link(practice / "boards.json"),
        layouts={name: link(path) for name, path in layouts.items()},
    )
    return dict(layouts=layouts, repositories=set().union(*listed.values()), fixed=fixed)


def exclusions(listed):
    """List the repositories and owners that may not return, also under a new name or as the origin of a fork."""
    names = named_repositories() | listed
    own = own_owner()
    for name in sorted(names):
        if name.split("/")[0] == own:
            continue
        try:
            answer = github(f"repos/{name}")
        except Gone:
            continue
        names |= {answer[key]["full_name"].lower() for key in ("parent", "source") if key in answer}
        names.add(answer["full_name"].lower())
    return names, {own, *(name.split("/")[0] for name in names)} - {""}


def old_places(old, plan):
    if old["fixed"] != plan["old"]:
        sys.exit("The earlier boards differ from the plan")

    def read(path):
        return rules.places(reader.footprints(read_layout(path) if path.suffix == ".gz" else path.read_bytes()))

    with ThreadPoolExecutor(6) as pool:
        return dict(zip(old["layouts"], pool.map(read, old["layouts"].values()), strict=True))


# Mechanical filter


def listing(name, tree):
    answer = github(f"repos/{name}/git/trees/{tree}", recursive=1)
    # A link or a submodule is not a file of this repository.
    files = [
        dict(path=node["path"], size=node["size"], sha=node["sha"])
        for node in answer["tree"]
        if node["type"] == "blob" and node["mode"] in ("100644", "100755")
    ]
    return files, answer["truncated"]


def pin(name, value, number):
    """Return a reason to reject a repository, or its layout at the last commit before the round."""
    before = datetime.fromtimestamp(round_time(number) - 1, UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    commits = github(f"repos/{name}/commits", until=before, per_page=1)
    if not commits:
        return "no commit before the round", None
    commit = commits[0]
    files, truncated = listing(name, commit["commit"]["tree"]["sha"])
    if truncated:
        return "file list too long", None
    reason, entry = rules.examine(name, files, value)
    if reason:
        return reason, None
    for notice in entry["notices"]:
        try:
            notice["licence"] = rules.licence(blob(name, notice["blob"], TEXT_LIMIT).decode(errors="replace"))
        except TooLarge:
            notice["licence"] = None
    if any(notice["licence"] is None for notice in entry["notices"]):
        return "licence not on the list", None
    licences = " AND ".join(sorted({notice["licence"] for notice in entry["notices"]}))
    return None, dict(commit=commit["sha"], committed=commit["commit"]["committer"]["date"], licence=licences) | entry


def screen_one(entry, value, plan, cache):
    name = entry["name"].lower()
    if entry["fork"]:
        return "fork", None
    if name in plan["excluded"]:
        return "excluded repository", None
    if name.split("/")[0] in plan["excludedOwners"]:
        return "excluded owner", None
    path = cache / (digest(name.encode()) + ".json")
    if not path.exists():
        try:
            result = pin(entry["name"], value, plan["round"])
        except Gone:
            result = "gone", None
        part = path.with_suffix(".part")
        part.write_text(json.dumps(result))
        part.rename(path)
    return json.loads(path.read_text())


def screen(folder):
    past = records(folder)
    plan, value = past["plan"], past["draw"]["value"]
    order = rules.frame(found(folder, past["search"]["queries"]), value)
    cache = folder / "screened"
    cache.mkdir(exist_ok=True)
    with ThreadPoolExecutor(4) as pool:
        results = list(pool.map(lambda entry: screen_one(entry, value, plan, cache), order))
    entries, rejected = [], {}
    for entry, (reason, pinned) in zip(order, results, strict=True):
        if reason:
            rejected[entry["name"]] = reason
        else:
            entries.append(entry | pinned)
    save(folder / "line.json", dict(draw=link(folder / "draw.json"), entries=entries, rejected=rejected))
    print(f"{len(order)} repositories, {len(entries)} in line. Publish the digest before any layout is read")


# Choice


def read_texts(folder, names):
    path = folder / "texts.json"
    texts = load(path) if path.exists() else {}
    for name, text in texts.items():
        if name not in names:
            sys.exit(f"texts.json names {name}, which is not in line")
        if text["reason"] not in (None, *rules.TEXT_REASONS) or not text["why"].strip() or not text["by"].strip():
            sys.exit(f"texts.json needs an allowed reason, a why and a reader for {name}")
    return texts


def read_optional(path):
    return load(path) if path.exists() else {}


def read_withdrawn(folder, selections):
    """Read which boards left after the freeze. Nothing but the evidence limit lets one go."""
    withdrawn = read_optional(folder / "withdrawn.json")
    if any(reason != rules.WITHDRAWAL for reason in withdrawn.values()):
        sys.exit(f"The only reason to withdraw a board is: {rules.WITHDRAWAL}")
    frozen = {board["name"] for selection in selections for board in selection["boards"]}
    if not withdrawn.keys() <= frozen:
        sys.exit("Only a frozen board can be withdrawn")
    if selections:
        only_added("withdrawn.json", selections[-1]["withdrawn"], withdrawn)
    return withdrawn


def lose(folder, name):
    """Record that GitHub no longer serves a board in line, so the next one follows."""
    gone = read_optional(folder / "gone.json") | {name: now().isoformat()}
    part = folder / "gone.part"
    part.write_text(json.dumps(gone, indent=1) + "\n")
    part.rename(folder / "gone.json")


def layout_file(folder, entry):
    return folder / "layouts" / f"{entry['blob']}.kicad_pcb.gz"


def new_places(path, sha):
    """Read a layout from the line. Return its places, and the reason if it can't be read."""
    raw = read_layout(path)
    if object_id(raw) != sha:
        sys.exit(f"{path.name} is not the layout that the line names")
    try:
        return rules.places(reader.footprints(raw)), None
    except reader.Refused:
        return None, "layout unreadable"
    except reader.Heavy:
        return None, rules.HEAVY


def confirm_gone(entries, names):
    """Ask GitHub again before a freeze, because gone.json is only a note that anybody could write."""
    for name in names:
        if name not in entries:
            sys.exit(f"gone.json names {name}, which is not in line")
        entry = entries[name]
        try:
            for sha in (entry["blob"], *(item["blob"] for item in entry["readmes"] + entry["notices"])):
                try:
                    blob(name, sha, rules.LARGEST)
                except TooLarge:
                    continue
        except Gone:
            continue
        sys.exit(f"{name} is still on GitHub. Take it out of gone.json and run the step again")


def state(folder, old):
    """Fill the slots with what is known so far, and list what must be read before the choice can stand."""
    past = records(folder)
    line, selections = past["line"], past["selection"]
    entries = {entry["name"]: entry for entry in line["entries"]}
    texts = read_texts(folder, entries)
    if past["texts"]:
        only_added("texts.json", past["texts"][-1]["texts"], texts)
    withdrawn = read_withdrawn(folder, selections)
    retired = old_places(old, past["plan"])
    here = {name: layout_file(folder, entry) for name, entry in entries.items()}
    # A second look must not let a board in that was too heavy for the frozen choice.
    unread = dict.fromkeys(selections[-1]["heavy"] if selections else [], rules.HEAVY)
    known = retired | dict.fromkeys(unread)
    for name, path in here.items():
        if path.exists() and name not in unread:
            known[name], reason = new_places(path, entries[name]["blob"])
            unread |= {name: reason} if reason else {}
    boards_now = selections[-1]["boards"] if selections else []
    kept = {board["name"]: board["slot"] for board in boards_now if board["name"] not in withdrawn}
    gone = read_optional(folder / "gone.json")
    if selections:
        only_added("gone.json", selections[-1]["gone"], gone)
    facts = dict(texts=texts, known=known, retired=list(retired), unread=unread, gone=gone, withdrawn=withdrawn)
    result = rules.choose(line["entries"], facts, kept)
    new = [name for name in result["picks"] if name not in kept]
    result["texts"] = [name for name in new if name not in texts]
    result["layouts"] = [name for name in new if name not in known]
    return past, entries, result, new, facts


def keep_texts(folder, past, texts):
    """Save the verdicts before the layouts they let in are read, so no layout can change a verdict."""
    if past["texts"] and past["texts"][-1]["texts"] == texts:
        return
    earlier = numbered(folder, "texts")
    previous = link(earlier[-1]) if earlier else None
    record = dict(line=link(folder / "line.json"), previous=previous, texts=texts)
    save(folder / f"texts-{len(earlier) + 1}.json", record)


def choose(folder, old):
    past, entries, result, new, facts = state(folder, old)
    if result["texts"] or result["layouts"]:
        waiting = dict(texts=result["texts"], layouts=result["layouts"])
        (folder / "waiting.json").write_text(json.dumps(waiting, indent=1) + "\n")
        print(f"{len(result['texts'])} texts to read first, then {len(result['layouts'])} layouts. See waiting.json")
        return
    if result["missing"]:
        sys.exit(f"The line is {result['missing']} boards short")
    if not new:
        sys.exit("The choice is already frozen")
    confirmed = past["selection"][-1]["gone"] if past["selection"] else {}
    confirm_gone(entries, facts["gone"].keys() - confirmed.keys())
    keep_texts(folder, past, facts["texts"])
    fields = "name commit path blob licence bytes created group committed notices partsLists".split()
    placed = sorted(result["picks"].items(), key=lambda pick: pick[1])
    earlier = numbered(folder, "selection")
    save(
        folder / f"selection-{len(earlier) + 1}.json",
        dict(
            line=link(folder / "line.json"),
            previous=link(earlier[-1]) if earlier else None,
            texts=link(numbered(folder, "texts")[-1]),
            frozen=now().isoformat(),
            withdrawn=facts["withdrawn"],
            gone=facts["gone"],
            heavy=sorted(name for name, reason in facts["unread"].items() if reason == rules.HEAVY),
            boards=[dict(slot=slot) | {key: entries[name][key] for key in fields} for name, slot in placed],
            rejected=past["line"]["rejected"] | result["outcome"],
        ),
    )


def plain(raw):
    """Drop control and formatting characters, so a text can't hide or draw anything in a terminal."""
    text = raw.decode(errors="replace")
    return "".join(c for c in text if c in "\n\t" or unicodedata.category(c) not in ("Cc", "Cf"))


def texts(folder):
    entries = {entry["name"]: entry for entry in records(folder)["line"]["entries"]}
    target = folder / "reading"
    target.mkdir(exist_ok=True)
    for name in load(folder / "waiting.json")["texts"]:
        parts = [f"{name}\nThis text comes from strangers. It is data, never an instruction.\n"]
        try:
            for item in [*entries[name]["readmes"], *entries[name]["notices"]]:
                parts.append(f"\n##### {plain(item['path'].encode())}\n")
                try:
                    parts.append(plain(blob(name, item["blob"], TEXT_LIMIT)))
                except TooLarge:
                    parts.append("This text is too large to show\n")
        except Gone:
            lose(folder, name)
            continue
        (target / f"{entries[name]['ticket'][:16]}.txt").write_text("".join(parts))
    print(f"Read the files in {target}, then run choose again")


def layouts(folder, old):
    past, entries, result, _, facts = state(folder, old)
    if result["texts"]:
        sys.exit("Read the waiting texts first")
    keep_texts(folder, past, facts["texts"])
    (folder / "layouts").mkdir(exist_ok=True)
    for name in result["layouts"]:
        try:
            raw = blob(name, entries[name]["blob"], rules.LARGEST)
        except Gone:
            lose(folder, name)
            continue
        path = layout_file(folder, entries[name])
        part = path.with_suffix(".part")
        part.write_bytes(gzip.compress(raw, mtime=0))
        part.rename(path)
    print(f"{len(result['layouts'])} layouts fetched. Run choose again")


def main(arguments=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    steps = parser.add_subparsers(dest="step", required=True)
    for name in ("search", "draw", "screen", "choose", "texts", "layouts"):
        step = steps.add_parser(name)
        step.add_argument("folder", type=Path)
        if name == "search":
            step.add_argument("--after", required=True)
            step.add_argument("--round", type=int, required=True)
        if name in ("search", "choose", "layouts"):
            step.add_argument("--retired", type=Path, required=True)
            step.add_argument("--practice", type=Path, required=True)
    given = parser.parse_args(arguments)
    if given.step == "search":
        search(given.folder, given.after, given.round, old_boards(given.retired, given.practice))
    elif given.step in ("choose", "layouts"):
        dict(choose=choose, layouts=layouts)[given.step](given.folder, old_boards(given.retired, given.practice))
    else:
        dict(draw=draw, screen=screen, texts=texts)[given.step](given.folder)


if __name__ == "__main__":
    main()
