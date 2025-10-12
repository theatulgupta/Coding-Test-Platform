/**
 * Quick Load Test - Tests server robustness with concurrent requests
 */

const http = require("http");

const BASE_URL = "http://localhost:3000";
const NUM_STUDENTS = 40;

let successCount = 0;
let errorCount = 0;
let totalRequests = 0;

function makeRequest(studentNum) {
  return new Promise((resolve) => {
    const studentName = `Student${String(studentNum).padStart(3, "0")}`;
    const data = JSON.stringify({
      questionNumber: 1,
      studentName: studentName,
      code: `ListNode* reverseList(ListNode* head) {
    ListNode* prev = nullptr;
    while (head) {
        ListNode* next = head->next;
        head->next = prev;
        prev = head;
        head = next;
    }
    return prev;
}`,
    });

    const options = {
      hostname: "localhost",
      port: 3000,
      path: "/api/test-code",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": data.length,
      },
    };

    totalRequests++;
    const req = http.request(options, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => {
        if (res.statusCode === 200) {
          successCount++;
          console.log(`✓ Student ${studentNum} - ${studentName}: SUCCESS`);
        } else {
          errorCount++;
          console.log(
            `✗ Student ${studentNum} - ${studentName}: FAILED (${res.statusCode})`
          );
        }
        resolve();
      });
    });

    req.on("error", (error) => {
      errorCount++;
      console.log(
        `✗ Student ${studentNum} - ${studentName}: ERROR - ${error.message}`
      );
      resolve();
    });

    req.write(data);
    req.end();
  });
}

async function runLoadTest() {
  console.log(
    `\n🔥 Starting load test with ${NUM_STUDENTS} concurrent students...\n`
  );
  const startTime = Date.now();

  // Create all requests concurrently
  const promises = [];
  for (let i = 1; i <= NUM_STUDENTS; i++) {
    promises.push(makeRequest(i));
  }

  await Promise.all(promises);

  const duration = Date.now() - startTime;

  console.log(`\n${"=".repeat(60)}`);
  console.log("📊 LOAD TEST RESULTS");
  console.log("=".repeat(60));
  console.log(`Total Students:      ${NUM_STUDENTS}`);
  console.log(`Total Requests:      ${totalRequests}`);
  console.log(`✅ Successful:        ${successCount}`);
  console.log(`❌ Failed:            ${errorCount}`);
  console.log(`⏱️  Duration:          ${(duration / 1000).toFixed(2)}s`);
  console.log(
    `📈 Throughput:        ${(totalRequests / (duration / 1000)).toFixed(
      2
    )} req/s`
  );
  console.log("=".repeat(60));

  if (errorCount === 0) {
    console.log(
      "\n✅ SUCCESS: Server handled all 40 concurrent students without errors!"
    );
  } else {
    console.log(`\n⚠️  WARNING: ${errorCount} requests failed`);
  }
}

// Give server time to start if needed
setTimeout(runLoadTest, 500);
