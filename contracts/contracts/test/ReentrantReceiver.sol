// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Test owner that calls back into FolioMarket while receiving a
///         withdrawal (any calldata the test chooses: another `withdraw`, a
///         `refund`, a `release`). It records what the reentrant call
///         returned and then accepts the value, so the test can check that
///         the guard refused the reentry.
contract ReentrantReceiver {
    address public immutable target;
    bytes public payload;
    bool public attempted;
    bool public reentryOk;
    bytes public reentryResult;
    uint256 public received;

    constructor(address target_) {
        target = target_;
    }

    function setPayload(bytes calldata payload_) external {
        payload = payload_;
    }

    receive() external payable {
        received += msg.value;
        if (attempted || payload.length == 0) return;
        attempted = true;
        (bool ok, bytes memory ret) = target.call(payload);
        reentryOk = ok;
        reentryResult = ret;
    }
}
