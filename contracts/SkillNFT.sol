// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC721/extensions/ERC721URIStorage.sol";
import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";

/**
 * @title SkillNFT (v2)
 * @notice Non-transferable ("soulbound") learning credentials.
 *
 * - Only accounts with MINTER_ROLE (the issuing server) can mint.
 * - Tokens cannot be transferred: a credential belongs to the learner it was
 *   issued to. Minting and burning are the only allowed movements.
 * - The admin can revoke (burn) a credential that was issued in error.
 * - Minting can be paused in an incident without redeploying.
 *
 * `mintSkillNFT(address,string)` keeps the v1 signature so the application
 * server works with both versions.
 */
contract SkillNFT is ERC721URIStorage, AccessControl, Pausable {
    bytes32 public constant MINTER_ROLE = keccak256("MINTER_ROLE");

    uint256 private _nextTokenId;

    event CredentialIssued(uint256 indexed tokenId, address indexed learner, string metadataURI);
    event Revoked(uint256 indexed tokenId, address indexed learner, string reason);

    error Soulbound();

    constructor(string memory name, string memory symbol, address admin, address minter)
        ERC721(name, symbol)
    {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(MINTER_ROLE, minter);
    }

    /// @notice Issue a credential to `learner` with metadata at `metadataURI`.
    function mintSkillNFT(address learner, string memory metadataURI)
        public
        onlyRole(MINTER_ROLE)
        whenNotPaused
        returns (uint256)
    {
        uint256 tokenId = _nextTokenId++;
        _safeMint(learner, tokenId);
        _setTokenURI(tokenId, metadataURI);
        emit CredentialIssued(tokenId, learner, metadataURI);
        return tokenId;
    }

    /// @notice Revoke (burn) a credential, e.g. after academic misconduct.
    function revoke(uint256 tokenId, string calldata reason) external onlyRole(DEFAULT_ADMIN_ROLE) {
        address learner = _requireOwned(tokenId);
        _burn(tokenId);
        emit Revoked(tokenId, learner, reason);
    }

    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    /// @notice Number of credentials ever issued (including revoked ones).
    function totalMinted() public view returns (uint256) {
        return _nextTokenId;
    }

    /// @dev Block every transfer except mint (from == 0) and burn (to == 0).
    function _update(address to, uint256 tokenId, address auth) internal override returns (address) {
        address from = _ownerOf(tokenId);
        if (from != address(0) && to != address(0)) revert Soulbound();
        return super._update(to, tokenId, auth);
    }

    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(ERC721URIStorage, AccessControl)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }
}
