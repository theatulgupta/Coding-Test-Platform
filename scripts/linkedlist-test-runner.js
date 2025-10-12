const CompilerPool = require("../src/services/compilerPool");

async function run() {
  const pool = new CompilerPool(1);
  const submissions = [
    {
      qNum: 1,
      name: "Reverse Linked List",
      code: `ListNode* reverseList(ListNode* head) {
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
    },
    {
      qNum: 2,
      name: "Merge Two Sorted Lists",
      code: `ListNode* mergeTwoLists(ListNode* list1, ListNode* list2) {
    ListNode dummy(0);
    ListNode* tail = &dummy;
    ListNode* a = list1;
    ListNode* b = list2;
    while (a && b) {
        if (a->val <= b->val) {
            tail->next = a;
            a = a->next;
        } else {
            tail->next = b;
            b = b->next;
        }
        tail = tail->next;
    }
    tail->next = a ? a : b;
    return dummy.next;
}`,
    },
    {
      qNum: 3,
      name: "Remove Nth From End",
      code: `ListNode* removeNthFromEnd(ListNode* head, int n) {
    ListNode dummy(0);
    dummy.next = head;
    ListNode* fast = &dummy;
    ListNode* slow = &dummy;
    for (int i = 0; i < n && fast; ++i) {
        fast = fast->next;
    }
    while (fast && fast->next) {
        fast = fast->next;
        slow = slow->next;
    }
    if (slow && slow->next) {
        ListNode* del = slow->next;
        slow->next = del->next;
    }
    return dummy.next;
}`,
    },
  ];

  try {
    for (const submission of submissions) {
      const result = await pool.compile(
        submission.qNum,
        submission.code,
        submission.name
      );
      console.log(`Question ${submission.qNum} (${submission.name})`);
      console.log(
        `  Score: ${result.score}/${result.maxScore}, Tests Passed: ${
          result.tests.filter((t) => t.passed).length
        }/${result.tests.length}`
      );
      if (result.complexity) {
        console.log(
          `  Complexity: ${result.complexity}, Optimization Score: ${result.optimizationScore}`
        );
      }
    }
  } finally {
    pool.shutdown();
  }
}

run()
  .then(() => {
    console.log("Linked list harness tests completed.");
    process.exit(0);
  })
  .catch((err) => {
    console.error("Harness failed:", err);
    process.exit(1);
  });
