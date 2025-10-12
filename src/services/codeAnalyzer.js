class CodeAnalyzer {
  static analyzeComplexity(code, qNum) {
    const cleanCode = code
      .replace(/\/\/.*$/gm, "")
      .replace(/\/\*[\s\S]*?\*\//g, "");

    const usesExtraContainer =
      /\bvector\s*<|\bdeque\s*<|\bstack\s*<|\bqueue\s*</.test(cleanCode);
    const usesLoop = /for\s*\(|while\s*\(/.test(cleanCode);

    const recursionTargets = {
      1: "reverseList",
      2: "mergeTwoLists",
      3: "removeNthFromEnd",
    };
    const targetName = recursionTargets[qNum];
    const recursionMatches = targetName
      ? cleanCode.match(new RegExp(`${targetName}\\s*\\(`, "g")) || []
      : [];
    const selfRecursiveCall = recursionMatches.length > 1;

    let complexity = "O(n)";
    let optimizationScore = 100;

    switch (parseInt(qNum, 10)) {
      case 1: // Reverse Linked List
        complexity = "O(n)";
        if (usesExtraContainer) {
          optimizationScore = 60;
        } else if (selfRecursiveCall) {
          optimizationScore = 90;
        } else if (usesLoop) {
          optimizationScore = 100;
        } else {
          optimizationScore = 70;
        }
        break;

      case 2: // Merge Two Sorted Lists
        complexity = "O(n + m)";
        if (usesExtraContainer) {
          optimizationScore = 60;
        } else if (selfRecursiveCall) {
          optimizationScore = 90;
        } else if (usesLoop) {
          optimizationScore = 100;
        } else {
          optimizationScore = 75;
        }
        break;

      case 3: // Remove Nth Node From End
        complexity = "O(n)";
        const hasTwoPointers = /fast|slow|dummy/.test(cleanCode);
        if (usesExtraContainer) {
          optimizationScore = 60;
        } else if (hasTwoPointers && usesLoop) {
          optimizationScore = 100;
        } else if (usesLoop) {
          optimizationScore = 85;
        } else {
          optimizationScore = 70;
        }
        break;
    }

    return { complexity, optimizationScore };
  }
}

module.exports = CodeAnalyzer;
