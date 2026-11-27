// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title IAgentID
/// @notice Minimal interface of the SPACE ID "Agent ID" soulbound ERC-721 on BNB Smart Chain
///         (mainnet: 0x60b9262456de011f7d15a54cdd8c48baaa8b022f).
/// @dev Only the functions AgentPayHub relies on. Behaviour verified against mainnet on 2026-11-27
///      (see docs/DESIGN_NOTES.md):
///      - `balanceOf(holder)` is 1 for a holder, 0 otherwise. Transfers revert with "Soulbound".
///      - `handleOf(holder)` returns the bare handle WITHOUT the ".ai" suffix (e.g. "chai"), or "" if none.
///      - `ownerOfHandle(handle)` returns the holder of a bare handle, or address(0) if unregistered.
///      - `tokenId == uint256(keccak256(bytes(handle)))`.
interface IAgentID {
    /// @notice Number of Agent IDs held by `owner` (0 or 1).
    function balanceOf(address owner) external view returns (uint256);

    /// @notice The bare handle (no ".ai") registered to `owner`, or an empty string.
    function handleOf(address owner) external view returns (string memory);

    /// @notice The address holding the bare `handle`, or address(0) if it is not registered.
    function ownerOfHandle(string calldata handle) external view returns (address);
}
