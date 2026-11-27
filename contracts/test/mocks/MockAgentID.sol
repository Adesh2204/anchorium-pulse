// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";

/// @title MockAgentID
/// @notice TEST/TESTNET ONLY. Soulbound ERC-721 that mimics the SPACE ID Agent ID interface:
///         one token per address, tokenId = keccak256(handle), transfers revert, open minting.
contract MockAgentID is ERC721 {
    /// @notice Handle (without ".ai") per holder.
    mapping(address => string) private _handles;
    /// @notice Holder per handle hash.
    mapping(bytes32 => address) private _owners;

    /// @notice Thrown on any transfer attempt.
    error Soulbound();
    /// @notice Thrown when the address already holds one or the handle is taken / empty.
    error CannotMint();

    constructor() ERC721("Mock Agent ID", "mAI") {}

    /// @notice Mint an Agent ID with `handle` to `to`. Permissionless: this is a mock.
    function mint(address to, string calldata handle) external returns (uint256 tokenId) {
        bytes32 h = keccak256(bytes(handle));
        if (balanceOf(to) != 0 || _owners[h] != address(0) || bytes(handle).length == 0) revert CannotMint();
        _handles[to] = handle;
        _owners[h] = to;
        tokenId = uint256(h);
        _mint(to, tokenId);
    }

    /// @notice Bare handle of `owner`, or "".
    function handleOf(address owner) external view returns (string memory) {
        return _handles[owner];
    }

    /// @notice Holder of the bare `handle`, or address(0).
    function ownerOfHandle(string calldata handle) external view returns (address) {
        return _owners[keccak256(bytes(handle))];
    }

    /// @dev Block every transfer except mint.
    function _update(address to, uint256 tokenId, address auth) internal override returns (address from) {
        from = _ownerOf(tokenId);
        if (from != address(0)) revert Soulbound();
        return super._update(to, tokenId, auth);
    }
}
