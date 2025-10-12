const { parentPort } = require("worker_threads");
const fs = require("fs");
const { exec } = require("child_process");
const path = require("path");
const CodeAnalyzer = require("./codeAnalyzer");

const submissionDir = path.join(__dirname, "../../submissions");

// Ensure submissions directory exists
if (!fs.existsSync(submissionDir)) {
  fs.mkdirSync(submissionDir, { recursive: true });
}

const testCases = {
  1: [
    { input: { list: [] }, expected: "[]", points: 3 },
    { input: { list: [1] }, expected: "[1]", points: 3 },
    { input: { list: [1, 2] }, expected: "[2,1]", points: 3 },
    { input: { list: [1, 2, 3] }, expected: "[3,2,1]", points: 3 },
    { input: { list: [1, 2, 3, 4, 5] }, expected: "[5,4,3,2,1]", points: 3 },
    { input: { list: [5, 4, 3, 2, 1] }, expected: "[1,2,3,4,5]", points: 2 },
    { input: { list: [-3, -2, -1, 0] }, expected: "[0,-1,-2,-3]", points: 2 },
    { input: { list: [7, 7, 7] }, expected: "[7,7,7]", points: 2 },
    {
      input: { list: [1, 3, 5, 7, 9, 11] },
      expected: "[11,9,7,5,3,1]",
      points: 2,
    },
    {
      input: { list: [2, 4, 6, 8, 10, 12, 14, 16] },
      expected: "[16,14,12,10,8,6,4,2]",
      points: 2,
    },
  ],
  2: [
    {
      input: { list1: [], list2: [] },
      expected: "[]",
      points: 3,
    },
    {
      input: { list1: [], list2: [0] },
      expected: "[0]",
      points: 3,
    },
    {
      input: { list1: [1, 2, 4], list2: [1, 3, 4] },
      expected: "[1,1,2,3,4,4]",
      points: 3,
    },
    {
      input: { list1: [-3, -1, 2, 5], list2: [-2, 0, 0, 7] },
      expected: "[-3,-2,-1,0,0,2,5,7]",
      points: 3,
    },
    {
      input: { list1: [2, 4, 6], list2: [1, 3, 5, 7] },
      expected: "[1,2,3,4,5,6,7]",
      points: 3,
    },
    {
      input: { list1: [1, 1, 1], list2: [1, 1] },
      expected: "[1,1,1,1,1]",
      points: 2,
    },
    {
      input: { list1: [-5], list2: [-10, -5, 0, 5] },
      expected: "[-10,-5,-5,0,5]",
      points: 2,
    },
    {
      input: { list1: [0, 2, 2, 2], list2: [1, 1, 1, 3] },
      expected: "[0,1,1,1,2,2,2,3]",
      points: 2,
    },
    {
      input: { list1: [5, 10], list2: [] },
      expected: "[5,10]",
      points: 2,
    },
    {
      input: { list1: [-2, -1, 1, 4], list2: [-3, 0, 2, 3, 5] },
      expected: "[-3,-2,-1,0,1,2,3,4,5]",
      points: 2,
    },
  ],
  3: [
    {
      input: { list: [1], n: 1 },
      expected: "[]",
      points: 3,
    },
    {
      input: { list: [1, 2], n: 1 },
      expected: "[1]",
      points: 3,
    },
    {
      input: { list: [1, 2], n: 2 },
      expected: "[2]",
      points: 3,
    },
    {
      input: { list: [1, 2, 3, 4, 5], n: 2 },
      expected: "[1,2,3,5]",
      points: 3,
    },
    {
      input: { list: [1, 2, 3, 4, 5], n: 5 },
      expected: "[2,3,4,5]",
      points: 3,
    },
    {
      input: { list: [10, 20, 30, 40, 50, 60], n: 3 },
      expected: "[10,20,30,50,60]",
      points: 2,
    },
    {
      input: { list: [7, 7, 7, 7], n: 2 },
      expected: "[7,7,7]",
      points: 2,
    },
    {
      input: { list: [-3, -2, -1, 0, 1], n: 4 },
      expected: "[-3,-1,0,1]",
      points: 2,
    },
    {
      input: { list: [1, 2, 3], n: 3 },
      expected: "[2,3]",
      points: 2,
    },
    {
      input: { list: [5, 1, 5, 1, 5, 1], n: 1 },
      expected: "[5,1,5,1,5]",
      points: 2,
    },
  ],
};

const limitedTestCases = {
  1: testCases[1].slice(0, 3),
  2: testCases[2].slice(0, 3),
  3: testCases[3].slice(0, 3),
};

function createFullCode(qNum, studentCode) {
  const headers = `#include <iostream>
#include <vector>
#include <string>
#include <sstream>
using namespace std;

struct ListNode {
    int val;
    ListNode* next;
    ListNode(int x) : val(x), next(nullptr) {}
};

ListNode* buildList(const vector<int>& vals) {
    ListNode dummy(0);
    ListNode* cur = &dummy;
    for (int v : vals) {
        cur->next = new ListNode(v);
        cur = cur->next;
    }
    return dummy.next;
}

vector<int> toVector(ListNode* head) {
    vector<int> out;
    while (head) {
        out.push_back(head->val);
        head = head->next;
    }
    return out;
}

string listToString(ListNode* head) {
    vector<int> vals = toVector(head);
    string result = "[";
    for (size_t i = 0; i < vals.size(); ++i) {
        if (i) result += ",";
        result += to_string(vals[i]);
    }
    result += "]";
    return result;
}

void freeList(ListNode* head) {
    while (head) {
        ListNode* next = head->next;
        delete head;
        head = next;
    }
}`;

  let mainFn = "";
  if (qNum === 1) {
    mainFn = `int main() {
    vector<vector<int>> tests = {
        {},
        {1},
        {1,2},
        {1,2,3},
        {1,2,3,4,5},
        {5,4,3,2,1},
        {-3,-2,-1,0},
        {7,7,7},
        {1,3,5,7,9,11},
        {2,4,6,8,10,12,14,16}
    };

    for (const auto& vals : tests) {
        ListNode* head = buildList(vals);
        ListNode* result = reverseList(head);
        cout << listToString(result) << "\\n";
        freeList(result);
    }
    return 0;
}`;
  } else if (qNum === 2) {
    mainFn = `int main() {
    vector<pair<vector<int>, vector<int>>> tests = {
        {{}, {}},
        {{}, {0}},
        {{1,2,4}, {1,3,4}},
        {{-3,-1,2,5}, {-2,0,0,7}},
        {{2,4,6}, {1,3,5,7}},
        {{1,1,1}, {1,1}},
        {{-5}, {-10,-5,0,5}},
        {{0,2,2,2}, {1,1,1,3}},
        {{5,10}, {}},
        {{-2,-1,1,4}, {-3,0,2,3,5}}
    };

    for (const auto& tc : tests) {
        ListNode* list1 = buildList(tc.first);
        ListNode* list2 = buildList(tc.second);
        ListNode* merged = mergeTwoLists(list1, list2);
        cout << listToString(merged) << "\\n";
        freeList(merged);
    }
    return 0;
}`;
  } else if (qNum === 3) {
    mainFn = `int main() {
    struct CaseData { vector<int> vals; int n; };
    vector<CaseData> tests = {
        {{1}, 1},
        {{1,2}, 1},
        {{1,2}, 2},
        {{1,2,3,4,5}, 2},
        {{1,2,3,4,5}, 5},
        {{10,20,30,40,50,60}, 3},
        {{7,7,7,7}, 2},
        {{-3,-2,-1,0,1}, 4},
        {{1,2,3}, 3},
        {{5,1,5,1,5,1}, 1}
    };

    for (const auto& tc : tests) {
        ListNode* head = buildList(tc.vals);
        ListNode* result = removeNthFromEnd(head, tc.n);
        cout << listToString(result) << "\\n";
        freeList(result);
    }
    return 0;
}`;
  }

  return `${headers}

${studentCode}

${mainFn}`;
}

function evaluateOutput(qNum, stdout, tests) {
  const lines = stdout.trim().split("\n");
  let score = 0;
  let testResults = [];

  tests.forEach((test, i) => {
    const expected = test.expected.toString().trim();
    const actual = lines[i] ? lines[i].trim() : "No output";
    const passed = actual === expected;
    const points = passed ? test.points : 0;
    score += points;

    testResults.push({
      testCase: i + 1,
      input: JSON.stringify(test.input),
      expected,
      actual,
      passed,
      points,
    });
  });

  return { score, maxScore: 25, tests: testResults };
}

function cleanupFiles(fileList) {
  fileList.forEach((file) => {
    try {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch (err) {
      // Ignore cleanup errors
    }
  });
}

parentPort.on(
  "message",
  async ({ jobId, qNum, code, studentName, fullTests }) => {
    const startTime = Date.now();

    try {
      const tests = fullTests ? testCases[qNum] : limitedTestCases[qNum];
      if (!tests) {
        throw new Error(`No test cases available for question ${qNum}`);
      }

      const fullCode = createFullCode(qNum, code);
      const uniqueId = `${Date.now()}_${Math.random()
        .toString(36)
        .substr(2, 9)}`;
      const fileName = path.join(
        submissionDir,
        `temp_${uniqueId}_q${qNum}.cpp`
      );
      const exeName = path.join(submissionDir, `temp_${uniqueId}_q${qNum}`);

      fs.writeFileSync(fileName, fullCode);

      const compileCmd = `g++ -std=c++17 -O2 -Wall -Wextra -o "${exeName}" "${fileName}"`;

      exec(
        compileCmd,
        {
          timeout: parseInt(process.env.COMPILE_TIMEOUT_MS || "10000", 10),
          maxBuffer: parseInt(
            process.env.COMPILE_MAX_BUFFER || `${512 * 1024}`,
            10
          ),
          killSignal: "SIGKILL",
        },
        (error, stdout, stderr) => {
          if (error) {
            cleanupFiles([fileName, exeName, exeName + ".exe"]);
            parentPort.postMessage({
              jobId,
              success: false,
              error: `Compilation Error: ${stderr || error.message}`,
              processingTime: Date.now() - startTime,
            });
            return;
          }

          const runCmd =
            process.platform === "win32" ? `"${exeName}.exe"` : `"${exeName}"`;
          exec(
            runCmd,
            {
              timeout: parseInt(process.env.RUN_TIMEOUT_MS || "5000", 10),
              maxBuffer: parseInt(
                process.env.RUN_MAX_BUFFER || `${1024 * 1024}`,
                10
              ),
              killSignal: "SIGKILL",
            },
            (runError, runStdout, runStderr) => {
              cleanupFiles([fileName, exeName, exeName + ".exe"]);

              if (runError) {
                let errorMsg = runError.message;
                if (runError.killed && runError.signal === "SIGKILL") {
                  errorMsg =
                    "Time Limit Exceeded (TLE): Your solution is too slow. Consider optimizing your algorithm.";
                } else if (runStderr) {
                  errorMsg = `Runtime Error: ${runStderr}`;
                }
                parentPort.postMessage({
                  jobId,
                  success: false,
                  error: errorMsg,
                  processingTime: Date.now() - startTime,
                });
              } else {
                const result = evaluateOutput(qNum, runStdout, tests);
                const analysis = CodeAnalyzer.analyzeComplexity(code, qNum);

                parentPort.postMessage({
                  jobId,
                  success: true,
                  data: {
                    ...result,
                    complexity: analysis.complexity,
                    optimizationScore: analysis.optimizationScore,
                  },
                  processingTime: Date.now() - startTime,
                });
              }
            }
          );
        }
      );
    } catch (err) {
      parentPort.postMessage({
        jobId,
        success: false,
        error: `Processing Error: ${err.message}`,
        processingTime: Date.now() - startTime,
      });
    }
  }
);
