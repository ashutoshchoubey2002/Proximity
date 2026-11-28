const express = require("express");
const multer = require("multer");
const fs = require("fs");

const app = express();
const upload = multer({ limits: { fieldSize: 50 * 1024 * 1024 } });
const port = process.env.PORT || 3000;

app.use(express.urlencoded({ extended: false, limit: "50mb" }));
app.use((req, res, next) => {
    res.set("Access-Control-Allow-Origin", "*");
    next();
});

let locations = {};

const data = fs.readFileSync(__dirname + "/locations.csv", "utf8");
const lines = data.trim().split("\n");

for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split(",");
    if (parts.length < 4) {
        continue;
    }
    const id = Number(parts[0]);
    locations[id] = {
        id: id,
        lat: Number(parts[1]),
        long: Number(parts[2]),
        cat: parts[3].trim()
    };
}

function getNumber(value) {
    if (value === undefined || String(value).trim() === "") {
        return null;
    }
    const n = Number(value);
    if (isNaN(n) || !isFinite(n)) {
        return NaN;
    }
    return n;
}

function straightDistance(lat1, long1, lat2, long2) {
    return Math.sqrt((lat1 - lat2) ** 2 + (long1 - long2) ** 2);
}

function readLinkText(req, input) {
    if (req.files && req.files.length > 0) {
        return req.files[0].buffer.toString();
    }
    if (input.link === undefined || String(input.link).trim() === "") {
        return null;
    }
    const link = String(input.link).trim();
    if (link.length < 300 && fs.existsSync(link)) {
        return fs.readFileSync(link, "utf8");
    }
    return link;
}

function buildGraph(linkText) {
    const graph = {};
    const rows = linkText.split("\n");

    for (const row of rows) {
        const parts = row.trim().split(/\s+/);
        if (parts.length < 2) {
            continue;
        }
        const a = Number(parts[0]);
        const b = Number(parts[1]);

        if (!locations[a] || !locations[b] || a === b) {
            continue;
        }
        if (!graph[a]) graph[a] = new Set();
        if (!graph[b]) graph[b] = new Set();
        graph[a].add(b);
        graph[b].add(a);
    }
    return graph;
}

function roadDistances(graph, startId, startDist) {
    const dist = {};
    const done = {};
    dist[startId] = startDist;
    let open = [startId];

    while (open.length > 0) {
        let best = 0;
        for (let i = 1; i < open.length; i++) {
            if (dist[open[i]] < dist[open[best]]) {
                best = i;
            }
        }
        const current = open[best];
        open.splice(best, 1);

        if (done[current]) {
            continue;
        }
        done[current] = true;

        const neighbours = graph[current] || [];
        for (const next of neighbours) {
            const a = locations[current];
            const b = locations[next];
            const newDist = dist[current] + straightDistance(a.lat, a.long, b.lat, b.long);

            if (dist[next] === undefined || newDist < dist[next]) {
                dist[next] = newDist;
                open.push(next);
            }
        }
    }
    return dist;
}

app.all("/search/", upload.any(), (req, res) => {
    const input = { ...req.query, ...req.body };

    const lat = getNumber(input.lat);
    const long = getNumber(input.long);
    const rad = getNumber(input.rad);
    const cat = input.cat ? String(input.cat).trim() : "";

    if (lat === null) return res.status(400).json({ error: "Latitude is not provided" });
    if (long === null) return res.status(400).json({ error: "Longitude is not provided" });
    if (cat === "") return res.status(400).json({ error: "Category is not provided" });
    if (rad === null) return res.status(400).json({ error: "Radius is not provided" });
    if (isNaN(lat)) return res.status(400).json({ error: "Latitude is not a number" });
    if (isNaN(long)) return res.status(400).json({ error: "Longitude is not a number" });
    if (isNaN(rad)) return res.status(400).json({ error: "Radius is not a number" });
    if (rad < 0) return res.status(400).json({ error: "Radius cannot be negative" });

    let dist = {};
    const linkText = readLinkText(req, input);

    if (linkText === null) {
        for (const id in locations) {
            const l = locations[id];
            dist[id] = straightDistance(l.lat, l.long, lat, long);
        }
    } else {
        const graph = buildGraph(linkText);

        let startId = null;
        let startDist = Infinity;
        for (const id in locations) {
            const l = locations[id];
            const d = straightDistance(l.lat, l.long, lat, long);
            if (d < startDist) {
                startDist = d;
                startId = Number(id);
            }
        }
        dist = roadDistances(graph, startId, startDist);
    }

    let result = [];

    for (const id in dist) {
        const location = locations[id];
        if (location.cat !== cat) {
            continue;
        }
        const circle = straightDistance(location.lat, location.long, lat, long);
        if (circle <= rad + 1e-12) {
            result.push({ id: Number(id), road: dist[id], circle: circle });
        }
    }

    result.sort((a, b) => {
        const diff = Math.round(a.road * 1e12) - Math.round(b.road * 1e12);
        if (diff !== 0) return diff;
        if (a.circle !== b.circle) return a.circle - b.circle;
        return a.id - b.id;
    });

    result = result.slice(0, 10);

    res.json({ ids: result.map(x => x.id) });
});

app.listen(port, "0.0.0.0", () => {
    console.log("Server running on port " + port);
});