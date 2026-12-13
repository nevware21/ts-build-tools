/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2026 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

// Included by the rollup.config.js of the packages that bundle third-party packages into their dist files

const fs = require("fs");

// The packages bundled into the dist files (by name and version), for THIRD-PARTY-NOTICES.txt
const bundledPackages = {};

/**
 * Returns the bundled package (name, version, license and license text) that the module is part
 * of, or null when it is not part of one (in a node_modules folder).
 */
function readBundledPackage(id) {
    const parts = id.replace(/^\0/, "").replace(/\?.*$/, "").split(/[\\/]/);
    const idx = parts.lastIndexOf("node_modules");
    if (idx < 0 || idx + 1 >= parts.length) {
        return null;
    }

    const root = parts.slice(0, idx + (parts[idx + 1].charAt(0) === "@" ? 3 : 2)).join("/");
    const pkg = JSON.parse(fs.readFileSync(root + "/package.json", "utf8"));
    let license = pkg.license;
    if (license && typeof license !== "string") {
        license = license.type;
    } else if (!license && Array.isArray(pkg.licenses)) {
        license = pkg.licenses.map((value) => value.type || value).join(" OR ");
    }

    const licenseFile = fs.readdirSync(root).filter((name) => /^(licen[sc]e|copying)([-.].*)?$/i.test(name)).sort()[0];
    let repository = pkg.repository && (pkg.repository.url || pkg.repository);
    if (typeof repository !== "string") {
        repository = "";
    } else if (/^[\w.-]+\/[\w.-]+$/.test(repository)) {
        // The "owner/name" shorthand of a GitHub repository
        repository = "https://github.com/" + repository;
    }

    return {
        name: pkg.name,
        version: pkg.version,
        license: license || "UNKNOWN",
        url: pkg.homepage || repository,
        text: licenseFile ? fs.readFileSync(root + "/" + licenseFile, "utf8").replace(/\r\n?/g, "\n").trim() : "",
        files: []
    };
}

/**
 * Lists the third-party packages bundled into the output file (with their licenses) in
 * dist/THIRD-PARTY-NOTICES.txt, which includes the packages of each output file written before.
 * @param packageName - The name of the package that is built, for the title of the file
 * @param outputFile - The output file, relative to the folder of the package
 */
export function thirdPartyNotices(packageName, outputFile) {
    return {
        name: "internal-third-party-notices",
        generateBundle(options, bundle) {
            Object.keys(bundle).forEach((fileName) => {
                const chunk = bundle[fileName];
                if (chunk.type === "chunk") {
                    Object.keys(chunk.modules).forEach((id) => {
                        if (chunk.modules[id].renderedLength > 0) {
                            const pkg = readBundledPackage(id);
                            if (pkg) {
                                const key = pkg.name + "@" + pkg.version;
                                const found = bundledPackages[key] = bundledPackages[key] || pkg;
                                if (found.files.indexOf(outputFile) === -1) {
                                    found.files.push(outputFile);
                                }
                            }
                        }
                    });
                }
            });
        },
        writeBundle() {
            const sep = "\n\n" + "-".repeat(80) + "\n\n";
            const notices = Object.keys(bundledPackages).sort().map((key) => {
                const pkg = bundledPackages[key];
                return pkg.name + " " + pkg.version + " (" + pkg.license + ")\n" +
                    (pkg.url ? pkg.url + "\n" : "") +
                    "Included in: " + pkg.files.sort().join(", ") +
                    (pkg.text ? "\n\n" + pkg.text : "");
            });

            fs.writeFileSync("./dist/THIRD-PARTY-NOTICES.txt",
                packageName + " - third-party notices\n\n" +
                "The files of the dist folder include code from the following packages, which are distributed\n" +
                "under their own licenses, as below." + sep + notices.join(sep) + "\n");
        }
    };
}
