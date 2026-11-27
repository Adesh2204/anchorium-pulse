// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {AggregatorV3Interface} from "../../src/interfaces/AggregatorV3Interface.sol";

/// @title MockAggregator
/// @notice TEST/TESTNET ONLY. Chainlink-style feed with a settable answer, timestamp and revert switch.
contract MockAggregator is AggregatorV3Interface {
    int256 public answer;
    uint256 public updatedAt;
    bool public shouldRevert;

    constructor(int256 answer_) {
        answer = answer_;
        updatedAt = block.timestamp;
    }

    /// @notice Set the answer and refresh `updatedAt` to now.
    function setAnswer(int256 answer_) external {
        answer = answer_;
        updatedAt = block.timestamp;
    }

    /// @notice Set an explicit `updatedAt` (to simulate staleness).
    function setUpdatedAt(uint256 updatedAt_) external {
        updatedAt = updatedAt_;
    }

    /// @notice Make `latestRoundData` revert.
    function setShouldRevert(bool v) external {
        shouldRevert = v;
    }

    function decimals() external pure returns (uint8) {
        return 8;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        require(!shouldRevert, "feed down");
        return (1, answer, updatedAt, updatedAt, 1);
    }
}
