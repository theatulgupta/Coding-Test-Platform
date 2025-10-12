/**
 * Load Testing Script for CodeAssess Platform
 * Simulates 40+ concurrent students submitting code
 */

const http = require("http");

const BASE_URL = "http://localhost:3000";
const CONCURRENT_STUDENTS = 40;
const REQUESTS_PER_STUDENT = 5; // test runs before submit

// Sample student codes
const testCodes = {
  1: `ListNode* reverseList(ListNode* head) {
    ListNode* prev = nullptr;
    ListNode* curr = head;
    while (curr) {
        ListNode* next = curr->next;
        curr->next = prev;
        prev = curr;
        curr = next;
    }
    return prev;
}`,
  2: `ListNode* mergeTwoLists(ListNode* list1, ListNode* list2) {
    ListNode dummy(0);
    ListNode* tail = &dummy;
    while (list1 && list2) {
        if (list1->val <= list2->val) {
            tail->next = list1;
            list1 = list1->next;
        } else {
            tail->next = list2;
            list2 = list2->next;
        }
        tail = tail->next;
    }
    tail->next = list1 ? list1 : list2;
    return dummy.next;
}`,
  3: `ListNode* removeNthFromEnd(ListNode* head, int n) {
    ListNode dummy(0);
    dummy.next = head;
    ListNode* fast = &dummy;
    ListNode* slow = &dummy;
    for (int i = 0; i < n; ++i) {
        fast = fast->next;
    }
    while (fast && fast->next) {
        fast = fast->next;
        slow = slow->next;
    }
    if (slow->next) {
        slow->next = slow->next->next;
    }
    return dummy.next;
}`,
};

function makeRequest(method, path, data) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: "localhost",
      port: 3000,
      path: path,
      method: method,
      headers: {
        "Content-Type": "application/json",
      },
      timeout: 60000, // 60 second timeout
    };

    const req = http.request(options, (res) => {
      let body = "";
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => {
        try {
          const result = {
            statusCode: res.statusCode,
            data: body ? JSON.parse(body) : null,
          };
          resolve(result);
        } catch (e) {
          resolve({ statusCode: res.statusCode, data: body, parseError: true });
        }
      });
    });

    req.on("error", (err) => {
      reject(err);
    });

    req.on("timeout", () => {
      req.destroy();
      reject(new Error("Request timeout"));
    });

    if (data) {
      req.write(JSON.stringify(data));
    }
    req.end();
  });
}

async function simulateStudent(studentId, rollNumber, name) {
  const results = {
    studentId,
    rollNumber,
    startExam: null,
    testRuns: [],
    submission: null,
    errors: [],
  };

  try {
    // 1. Start exam
    console.log(`[${rollNumber}] Starting exam...`);
    const startRes = await makeRequest("POST", "/api/start-exam", {
      rollNumber,
    });
    results.startExam = startRes;

    if (startRes.statusCode !== 201) {
      results.errors.push(`Start exam failed: ${startRes.statusCode}`);
      return results;
    }

    const startToken = startRes.data.token;

    // 2. Simulate multiple test runs (concurrent load)
    console.log(`[${rollNumber}] Running ${REQUESTS_PER_STUDENT} tests...`);
    const testPromises = [];
    for (let i = 0; i < REQUESTS_PER_STUDENT; i++) {
      const qNum = (i % 3) + 1;
      testPromises.push(
        makeRequest("POST", "/api/test-code", {
          questionNumber: qNum,
          code: testCodes[qNum],
          studentName: name,
        })
      );
    }

    const testResults = await Promise.allSettled(testPromises);
    testResults.forEach((result, idx) => {
      if (result.status === "fulfilled") {
        results.testRuns.push({
          question: (idx % 3) + 1,
          statusCode: result.value.statusCode,
          success: result.value.statusCode === 200,
        });
      } else {
        results.errors.push(`Test ${idx + 1} failed: ${result.reason.message}`);
      }
    });

    // 3. Submit answers
    console.log(`[${rollNumber}] Submitting exam...`);
    const submitRes = await makeRequest("POST", "/api/submit", {
      name: name,
      rollNumber: rollNumber,
      answers: testCodes,
      mcqAnswers: {},
      tabSwitchCount: 0,
      startToken: startToken,
    });

    results.submission = {
      statusCode: submitRes.statusCode,
      success: submitRes.statusCode === 201,
      score: submitRes.data?.totalScore,
      maxScore: submitRes.data?.maxScore,
    };

    console.log(
      `[${rollNumber}] ✅ Completed - Score: ${
        submitRes.data?.totalScore || 0
      }/${submitRes.data?.maxScore || 75}`
    );
  } catch (error) {
    results.errors.push(`Fatal error: ${error.message}`);
    console.error(`[${rollNumber}] ❌ Error: ${error.message}`);
  }

  return results;
}

async function runLoadTest() {
  console.log("🚀 Starting Load Test");
  console.log(`   Concurrent Students: ${CONCURRENT_STUDENTS}`);
  console.log(`   Test Runs per Student: ${REQUESTS_PER_STUDENT}`);
  console.log(
    `   Total Requests: ~${CONCURRENT_STUDENTS * (REQUESTS_PER_STUDENT + 2)}`
  );
  console.log("================================\n");

  // Check server health
  try {
    const health = await makeRequest("GET", "/api/health", null);
    if (health.statusCode !== 200) {
      console.error("❌ Server health check failed!");
      console.error("   Make sure server is running: npm run dev");
      process.exit(1);
    }
    console.log("✅ Server health check passed\n");
  } catch (err) {
    console.error("❌ Cannot connect to server!");
    console.error("   Make sure server is running: npm run dev");
    console.error(`   Error: ${err.message}`);
    process.exit(1);
  }

  const startTime = Date.now();

  // Create student simulations
  const studentPromises = [];
  for (let i = 0; i < CONCURRENT_STUDENTS; i++) {
    const studentNum = (i % 15) + 1;
    const rollNumber = `25MCSS${studentNum.toString().padStart(2, "0")}`;
    const name = `LOAD_TEST_STUDENT_${i + 1}`;

    // Add some randomness to avoid thundering herd
    const delay = Math.random() * 2000;
    const promise = new Promise((resolve) => setTimeout(resolve, delay)).then(
      () => simulateStudent(i + 1, rollNumber, name)
    );

    studentPromises.push(promise);
  }

  // Wait for all students to complete
  const allResults = await Promise.allSettled(studentPromises);

  const endTime = Date.now();
  const duration = ((endTime - startTime) / 1000).toFixed(2);

  // Analyze results
  console.log("\n================================");
  console.log("📊 Load Test Results");
  console.log("================================");

  let successful = 0;
  let failed = 0;
  let totalErrors = 0;

  allResults.forEach((result, idx) => {
    if (result.status === "fulfilled") {
      const studentResult = result.value;
      if (studentResult.submission?.success) {
        successful++;
      } else {
        failed++;
      }
      totalErrors += studentResult.errors.length;

      if (studentResult.errors.length > 0) {
        console.log(
          `\n⚠️  Student ${idx + 1} (${studentResult.rollNumber}) had errors:`
        );
        studentResult.errors.forEach((err) => console.log(`   - ${err}`));
      }
    } else {
      failed++;
      console.log(
        `\n❌ Student ${idx + 1} completely failed: ${result.reason}`
      );
    }
  });

  console.log(
    `\n✅ Successful Submissions: ${successful}/${CONCURRENT_STUDENTS}`
  );
  console.log(`❌ Failed Submissions: ${failed}/${CONCURRENT_STUDENTS}`);
  console.log(`⚠️  Total Errors: ${totalErrors}`);
  console.log(`⏱️  Total Duration: ${duration}s`);
  console.log(
    `📈 Throughput: ${(CONCURRENT_STUDENTS / duration).toFixed(2)} students/sec`
  );

  // Check server health after load test
  try {
    const finalHealth = await makeRequest("GET", "/api/health", null);
    console.log("\n🏥 Final Server Health:");
    console.log(JSON.stringify(finalHealth.data, null, 2));
  } catch (err) {
    console.error("\n❌ Server appears to have crashed during load test!");
  }

  console.log("\n================================");

  if (failed > 0 || totalErrors > 0) {
    console.log("\n⚠️  Load test completed with issues");
    process.exit(1);
  } else {
    console.log("\n✅ Load test passed successfully!");
    process.exit(0);
  }
}

// Run the load test
runLoadTest().catch((err) => {
  console.error("💥 Load test crashed:", err);
  process.exit(1);
});
