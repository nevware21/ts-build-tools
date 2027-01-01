/*
 * @nevware21/ts-build-tools
 * https://github.com/nevware21/ts-build-tools
 *
 * Copyright (c) 2022 NevWare21 Solutions LLC
 * Licensed under the MIT license.
 */

// eslint-disable-next-line @typescript-eslint/no-var-requires
const istanbulCoverage = require("istanbul-lib-coverage");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const istanbulReport = require("istanbul-lib-report");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const istanbulReportGenerator = require("istanbul-reports");

import * as fs from "fs";
import * as path from "path";
import { throwError } from "@nevware21/ts-utils";
import { IMergeCoverageArgs } from "./interfaces/IMergeCoverageArgs";
import { findFiles, findPath, getJson, getReportPath, isBelowFolder, normalizeCoverageKeys } from "./utils";

export { IMergeCoverageArgs, normalizeCoverageKeys };

/**
 * Matches the merged file of a coverage folder (relative to the coverage root), which must be the complete name
 * of the folder, so not one that only ends with it (such as "node-coverage")
 */
const MERGED_FILE_REGEX = /(^|\/)coverage\/coverage-final\.json$/;

export function findCoverage(thePath: string): string {
    let foundPath = findPath((thePath) => {
        if (fs.existsSync(thePath + "coverage")) {
            return thePath + "coverage";
        }

        if (fs.existsSync(thePath + ".git")) {
            // Looks like we are at the root of the repo, so stop
            return null;
        }

        return;
    }, thePath);

    if (!foundPath) {
        console.error("!!! Unable to locate coverage folder [" + path.join(process.cwd(), thePath) + "]");
    }

    return foundPath;
}

export function mergeCoverage(cfg: IMergeCoverageArgs) {
    let rootPath = cfg.coverageRoot;
    if (!rootPath) {
        rootPath = findCoverage("./");
        if (!rootPath) {
            console.error("No coverage directory found in parent or current directory");
            return;
        }
    }

    console.log(`Merging coverage files in ${rootPath} - [${fs.realpathSync(rootPath)}]`);
    if (!fs.statSync(rootPath).isDirectory()) {
        throwError("!!! The coverage root [" + rootPath + "] is not a folder");
    }

    // Find any files named "coverage-final.json" (excluding those of a report and any existing merged one).
    // Only the path below the coverage root is checked for a report, as the path of the root may also have
    // "report" in it. Normalize to forward slashes so the filter works correctly on Windows too
    const rootPrefix = rootPath.replace(/\\/g, "/").replace(/\/+$/, "") + "/";
    const mergedFile = rootPrefix + "coverage-final.json";
    let foundFiles = findFiles(rootPath, "coverage-final.json")
        .filter((possibleFile: string) => (possibleFile.indexOf("report") === -1 && !MERGED_FILE_REGEX.test(possibleFile)))
        .map((possibleFile: string) => rootPrefix + possibleFile);

    // The one directly in the coverage root is the merged file of an earlier run (which is written there),
    // unless it is the only one left, such as when a tool wrote its coverage there. It is never used when
    // the coverage root is named "coverage" (also when it is passed as "."), which is the default one
    let subFiles = foundFiles.filter((possibleFile: string) => possibleFile !== mergedFile);
    let jsonFiles = subFiles.length || path.basename(path.resolve(rootPath)) === "coverage" ? subFiles : foundFiles;

    console.log(`Found ${jsonFiles.length} coverage files to merge:`);
    jsonFiles.forEach((file: string) => console.log(`  merging: ${file}`));
    if (!jsonFiles.length) {
        // Keep the merged file and the report of an earlier run, rather than replacing them with empty ones
        console.error("!!! No coverage files to merge in [" + rootPath + "]");
        return;
    }

    // Create an empty map and merge in the maps of all the discovered .json files, normalizing
    // path keys to forward slashes so that nyc (backslash) and karma-typescript (forward slash)
    // entries are treated as the same file on Windows.
    let mergedMap = istanbulCoverage.createCoverageMap();
    jsonFiles.forEach((file: string) => {
        try {
            mergedMap.merge(istanbulCoverage.createCoverageMap(normalizeCoverageKeys(getJson(file))));
        } catch (e) {
            // Such as a file that was not completely written
            throwError("!!! Unable to merge the coverage file [" + file + "] - " + (e.message || e));
        }
    });

    // Create an empty coverage summary and merge in a file coverage
    //  summary for each of files in the merged map
    const mergedSummary = istanbulCoverage.createCoverageSummary();
    mergedMap.files().forEach((file: any) => {
        const coverageFile = mergedMap.fileCoverageFor(file);
        const coverageSummary = coverageFile.toSummary();
        mergedSummary.merge(coverageSummary);
    });

    // The report uses the path of each source file for its page (the merged file keeps the path as it is)
    const reportMap = istanbulCoverage.createCoverageMap();
    mergedMap.files().forEach((file: string) => {
        reportMap.addFileCoverage({ ...mergedMap.fileCoverageFor(file).toJSON(), path: getReportPath(file) });
    });

    // Generate the report
    const reportFolder = rootPath.replace(/[\\/]+$/, "") + "/report";
    const reportGenerationContext = istanbulReport.createContext({
        dir: reportFolder,
        defaultSummarizer: "nested",
        coverageMap: reportMap
    });

    // Never write a page outside of the report folder, whatever the paths in the coverage files are
    const writer = reportGenerationContext.writer;
    const writeFile = writer.writeFile;
    writer.writeFile = (file: string) => {
        if (!isBelowFolder(reportFolder, file)) {
            throwError("!!! The page [" + file + "] is not in the report folder [" + reportFolder + "]");
        }

        return writeFile.call(writer, file);
    };

    // call execute to synchronously create and write the report to disk
    const report = istanbulReportGenerator.create("html-spa");
    report.execute(reportGenerationContext);

    const txtReport = istanbulReportGenerator.create("text");
    txtReport.execute(istanbulReport.createContext({
        coverageMap: mergedMap
    }));

    const jsonReport = istanbulReportGenerator.create("json");
    jsonReport.execute(istanbulReport.createContext({
        dir: rootPath,

        coverageMap: mergedMap
    }));


    console.log(`Merged coverage generated in ${reportFolder}`);
}