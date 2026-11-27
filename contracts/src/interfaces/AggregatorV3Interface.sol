// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title AggregatorV3Interface
/// @notice Minimal copy of Chainlink's price-feed interface (avoids an extra dependency).
interface AggregatorV3Interface {
    /// @notice Number of decimals in the answer (8 for USD pairs).
    function decimals() external view returns (uint8);

    /// @notice Latest round data.
    /// @return roundId The round id.
    /// @return answer The price.
    /// @return startedAt When the round started.
    /// @return updatedAt When the answer was last updated.
    /// @return answeredInRound Deprecated; the round in which the answer was computed.
    function latestRoundData()
        external
        view
        returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
}
