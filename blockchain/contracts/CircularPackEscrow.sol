// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title CircularPackEscrow
/// @notice Tracks custody of reusable pallets between organisations and holds
///         a token deposit while a pallet is held by a non-owner.
/// @dev The interface is defined in docs/smart-contract-api.md.
contract CircularPackEscrow is AccessControl, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ---------------------------------------------------------------- Types

    enum PalletStatus {
        AtOwner,
        Held,
        InTransfer,
        Disputed,
        Retired
    }

    enum TransferStatus {
        Pending,
        Accepted,
        Cancelled,
        Disputed
    }

    enum DisputeReason {
        Missing,
        Damaged
    }

    enum DisputeStatus {
        Open,
        Resolved
    }

    enum Outcome {
        ReturnToSender,
        Reopen,
        ForfeitToOwner
    }

    struct Organisation {
        bool registered;
        string name;
    }

    struct Pallet {
        uint256 id;
        string packagingType;
        address owner;
        address custodian;
        PalletStatus status;
        address depositor;
        uint256 depositAmount;
    }

    struct Transfer {
        uint256 id;
        uint256 palletId;
        address sender;
        address receiver;
        bytes32 shipmentId;
        TransferStatus status;
        uint64 createdAt;
    }

    struct Dispute {
        uint256 id;
        uint256 palletId;
        uint256 transferId;
        address reporter;
        DisputeReason reason;
        bytes32 evidenceHash;
        DisputeStatus status;
        Outcome outcome;
        uint256 amountToOwner;
    }

    // --------------------------------------------------------------- Events

    event OrganisationRegistered(address indexed org, string name);

    event PalletRegistered(uint256 indexed palletId, address indexed owner);

    event TransferCreated(
        uint256 indexed transferId,
        uint256 indexed palletId,
        address indexed sender,
        address receiver,
        bytes32 shipmentId
    );

    /// @param depositTaken 0 when the receiver is the pallet's owner.
    /// @param refundedTo Zero address when there was no previous depositor.
    /// @param refundPaid 0 when there was no previous depositor.
    event TransferAccepted(
        uint256 indexed transferId,
        uint256 indexed palletId,
        address indexed receiver,
        uint256 depositTaken,
        address refundedTo,
        uint256 refundPaid
    );

    event TransferCancelled(
        uint256 indexed transferId,
        uint256 indexed palletId,
        address indexed sender
    );

    event DisputeOpened(
        uint256 indexed disputeId,
        uint256 indexed transferId,
        uint256 indexed palletId,
        address reporter,
        DisputeReason reason,
        bytes32 evidenceHash
    );

    /// @param amountRefunded Returned to the depositor; non-zero only for ForfeitToOwner.
    event DisputeResolved(
        uint256 indexed disputeId,
        uint256 indexed transferId,
        uint256 indexed palletId,
        Outcome outcome,
        uint256 amountToOwner,
        uint256 amountRefunded
    );

    // --------------------------------------------------------------- Errors

    error ZeroAddress();
    error OrganisationAlreadyRegistered(address org);
    error NotRegisteredOrganisation(address account);

    error InvalidPalletId();
    error PalletAlreadyRegistered(uint256 palletId);
    error PalletNotFound(uint256 palletId);
    error NotCustodian(uint256 palletId, address caller);
    error PalletNotTransferable(uint256 palletId, PalletStatus status);

    error InvalidReceiver(address receiver);
    error InvalidShipmentId();
    error TransferNotFound(uint256 transferId);
    error NotReceiver(uint256 transferId, address caller);
    error NotSender(uint256 transferId, address caller);
    error TransferNotPending(uint256 transferId, TransferStatus status);
    error EmptyBatch();

    error DisputeNotFound(uint256 disputeId);
    error DisputeNotOpen(uint256 disputeId);
    error UnexpectedAmount(uint256 amount);
    error AmountExceedsDeposit(uint256 amount, uint256 locked);

    // ------------------------------------------------------------ Constants

    bytes32 public constant RESOLVER_ROLE = keccak256("RESOLVER_ROLE");

    /// @notice Deposit per pallet held by a non-owner: 10 tokens with 18 decimals.
    uint256 public constant DEPOSIT_AMOUNT = 10 * 10 ** 18;

    string public constant PACKAGING_TYPE = "EPAL 1 Euro pallet (1200 x 800 mm)";

    // -------------------------------------------------------------- Storage

    IERC20 public immutable token;

    /// @notice Sum of all deposits currently held by this contract.
    uint256 public totalLocked;

    /// @notice Deposits currently locked per organisation.
    mapping(address org => uint256 amount) public lockedBy;

    mapping(address org => Organisation) internal _organisations;
    address[] internal _organisationList;

    mapping(uint256 palletId => Pallet) internal _pallets;
    uint256[] internal _palletIds;

    /// @dev Transfer and dispute IDs start at 1; 0 means "none".
    mapping(uint256 transferId => Transfer) internal _transfers;
    uint256 public transferCount;

    mapping(uint256 disputeId => Dispute) internal _disputes;
    uint256 public disputeCount;

    /// @notice The Pending or Disputed transfer of a pallet, or 0 if there is none.
    mapping(uint256 palletId => uint256 transferId) public activeTransferOf;

    /// @notice The latest dispute opened on a transfer, or 0 if there is none.
    mapping(uint256 transferId => uint256 disputeId) public disputeOfTransfer;

    // ---------------------------------------------------------- Constructor

    constructor(IERC20 token_) {
        token = token_;
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
    }

    // ---------------------------------------------------------------- Admin

    /// @notice Registers an organisation. Organisations cannot be renamed or removed.
    function registerOrganisation(
        address org,
        string calldata name
    ) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (org == address(0)) revert ZeroAddress();
        if (_organisations[org].registered) revert OrganisationAlreadyRegistered(org);

        _organisations[org] = Organisation({registered: true, name: name});
        _organisationList.push(org);

        emit OrganisationRegistered(org, name);
    }

    // -------------------------------------------------------- Organisations

    /// @notice Registers a pallet. The caller becomes its owner and custodian.
    function registerPallet(uint256 palletId) external {
        if (!_organisations[msg.sender].registered) revert NotRegisteredOrganisation(msg.sender);
        if (palletId == 0) revert InvalidPalletId();
        if (_pallets[palletId].owner != address(0)) revert PalletAlreadyRegistered(palletId);

        _pallets[palletId] = Pallet({
            id: palletId,
            packagingType: PACKAGING_TYPE,
            owner: msg.sender,
            custodian: msg.sender,
            status: PalletStatus.AtOwner,
            depositor: address(0),
            depositAmount: 0
        });
        _palletIds.push(palletId);

        emit PalletRegistered(palletId, msg.sender);
    }

    /// @notice Creates a Pending transfer of a pallet to another organisation.
    ///         Custody and tokens do not change until the receiver accepts.
    function createTransfer(
        uint256 palletId,
        address to,
        bytes32 shipmentId
    ) external returns (uint256 transferId) {
        Pallet storage pallet = _pallets[palletId];
        if (pallet.owner == address(0)) revert PalletNotFound(palletId);
        if (pallet.custodian != msg.sender) revert NotCustodian(palletId, msg.sender);
        if (pallet.status != PalletStatus.AtOwner && pallet.status != PalletStatus.Held) {
            revert PalletNotTransferable(palletId, pallet.status);
        }
        if (to == msg.sender) revert InvalidReceiver(to);
        if (!_organisations[to].registered) revert NotRegisteredOrganisation(to);
        if (shipmentId == bytes32(0)) revert InvalidShipmentId();

        transferId = ++transferCount;
        _transfers[transferId] = Transfer({
            id: transferId,
            palletId: palletId,
            sender: msg.sender,
            receiver: to,
            shipmentId: shipmentId,
            status: TransferStatus.Pending,
            createdAt: uint64(block.timestamp)
        });
        activeTransferOf[palletId] = transferId;
        pallet.status = PalletStatus.InTransfer;

        emit TransferCreated(transferId, palletId, msg.sender, to, shipmentId);
    }

    /// @notice Accepts a Pending transfer addressed to the caller.
    function acceptTransfer(uint256 transferId) external nonReentrant {
        _accept(transferId);
    }

    /// @notice Accepts several transfers atomically: all succeed or all revert.
    function acceptTransfers(uint256[] calldata transferIds) external nonReentrant {
        uint256 count = transferIds.length;
        if (count == 0) revert EmptyBatch();
        for (uint256 i = 0; i < count; ++i) {
            _accept(transferIds[i]);
        }
    }

    /// @notice Cancels a Pending transfer. Custody and tokens do not change.
    function cancelTransfer(uint256 transferId) external {
        Transfer storage transfer = _transfers[transferId];
        if (transfer.id == 0) revert TransferNotFound(transferId);
        if (transfer.sender != msg.sender) revert NotSender(transferId, msg.sender);
        if (transfer.status != TransferStatus.Pending) {
            revert TransferNotPending(transferId, transfer.status);
        }

        transfer.status = TransferStatus.Cancelled;
        _releasePallet(_pallets[transfer.palletId]);

        emit TransferCancelled(transferId, transfer.palletId, msg.sender);
    }

    /// @notice Opens a dispute on a Pending transfer addressed to the caller.
    ///         The transfer and pallet become Disputed, which blocks accept and
    ///         cancel and so freezes any deposit locked on the pallet.
    /// @param evidenceHash Optional hash of off-chain evidence; zero if none.
    function openDispute(
        uint256 transferId,
        DisputeReason reason,
        bytes32 evidenceHash
    ) external returns (uint256 disputeId) {
        Transfer storage transfer = _transfers[transferId];
        if (transfer.id == 0) revert TransferNotFound(transferId);
        if (transfer.receiver != msg.sender) revert NotReceiver(transferId, msg.sender);
        if (transfer.status != TransferStatus.Pending) {
            revert TransferNotPending(transferId, transfer.status);
        }

        disputeId = ++disputeCount;
        _disputes[disputeId] = Dispute({
            id: disputeId,
            palletId: transfer.palletId,
            transferId: transferId,
            reporter: msg.sender,
            reason: reason,
            evidenceHash: evidenceHash,
            status: DisputeStatus.Open,
            outcome: Outcome.ReturnToSender, // placeholder until resolved
            amountToOwner: 0
        });
        disputeOfTransfer[transferId] = disputeId;
        transfer.status = TransferStatus.Disputed;
        _pallets[transfer.palletId].status = PalletStatus.Disputed;

        emit DisputeOpened(
            disputeId,
            transferId,
            transfer.palletId,
            msg.sender,
            reason,
            evidenceHash
        );
    }

    // ------------------------------------------------------ Dispute Resolver

    /// @notice Resolves an Open dispute.
    /// @param amountToOwner Used only with ForfeitToOwner: the part of the
    ///        locked deposit paid to the pallet's owner. Must be 0 otherwise.
    function resolveDispute(
        uint256 disputeId,
        Outcome outcome,
        uint256 amountToOwner
    ) external onlyRole(RESOLVER_ROLE) nonReentrant {
        Dispute storage dispute = _disputes[disputeId];
        if (dispute.id == 0) revert DisputeNotFound(disputeId);
        if (dispute.status != DisputeStatus.Open) revert DisputeNotOpen(disputeId);
        if (outcome != Outcome.ForfeitToOwner && amountToOwner != 0) {
            revert UnexpectedAmount(amountToOwner);
        }

        Transfer storage transfer = _transfers[dispute.transferId];
        Pallet storage pallet = _pallets[dispute.palletId];
        address depositor = pallet.depositor;
        uint256 refund = 0;

        dispute.status = DisputeStatus.Resolved;
        dispute.outcome = outcome;
        dispute.amountToOwner = amountToOwner;

        if (outcome == Outcome.ReturnToSender) {
            // Custody and deposit stay with the sender.
            transfer.status = TransferStatus.Cancelled;
            _releasePallet(pallet);
        } else if (outcome == Outcome.Reopen) {
            // The receiver can accept normally again, or dispute again.
            transfer.status = TransferStatus.Pending;
            pallet.status = PalletStatus.InTransfer;
        } else {
            // ForfeitToOwner: the pallet is written off.
            uint256 locked = pallet.depositAmount;
            if (amountToOwner > locked) revert AmountExceedsDeposit(amountToOwner, locked);
            refund = locked - amountToOwner;

            if (locked > 0) {
                lockedBy[depositor] -= locked;
                totalLocked -= locked;
            }
            pallet.depositor = address(0);
            pallet.depositAmount = 0;
            pallet.custodian = pallet.owner;
            pallet.status = PalletStatus.Retired;
            transfer.status = TransferStatus.Cancelled;
            delete activeTransferOf[pallet.id];
        }

        emit DisputeResolved(
            disputeId,
            transfer.id,
            pallet.id,
            outcome,
            amountToOwner,
            refund
        );

        // Interactions. Both amounts are 0 unless the outcome is ForfeitToOwner.
        if (amountToOwner > 0) {
            token.safeTransfer(pallet.owner, amountToOwner);
        }
        if (refund > 0) {
            token.safeTransfer(depositor, refund);
        }
    }

    // ---------------------------------------------------------------- Views

    function getPallet(uint256 palletId) external view returns (Pallet memory) {
        Pallet storage pallet = _pallets[palletId];
        if (pallet.owner == address(0)) revert PalletNotFound(palletId);
        return pallet;
    }

    function getTransfer(uint256 transferId) external view returns (Transfer memory) {
        Transfer storage transfer = _transfers[transferId];
        if (transfer.id == 0) revert TransferNotFound(transferId);
        return transfer;
    }

    function getDispute(uint256 disputeId) external view returns (Dispute memory) {
        Dispute storage dispute = _disputes[disputeId];
        if (dispute.id == 0) revert DisputeNotFound(disputeId);
        return dispute;
    }

    /// @notice All registered pallet IDs, in registration order.
    function getPalletIds() external view returns (uint256[] memory) {
        return _palletIds;
    }

    /// @notice All registered organisations, in registration order.
    function getOrganisations()
        external
        view
        returns (address[] memory addrs, string[] memory names)
    {
        addrs = _organisationList;
        names = new string[](addrs.length);
        for (uint256 i = 0; i < addrs.length; ++i) {
            names[i] = _organisations[addrs[i]].name;
        }
    }

    function isOrganisation(address account) external view returns (bool) {
        return _organisations[account].registered;
    }

    // ------------------------------------------------------------- Internal

    /// @dev The general escrow rule of specification Section 3.4. All state is
    ///      updated before any token moves (checks-effects-interactions).
    function _accept(uint256 transferId) internal {
        Transfer storage transfer = _transfers[transferId];
        if (transfer.id == 0) revert TransferNotFound(transferId);
        if (transfer.receiver != msg.sender) revert NotReceiver(transferId, msg.sender);
        if (transfer.status != TransferStatus.Pending) {
            revert TransferNotPending(transferId, transfer.status);
        }

        Pallet storage pallet = _pallets[transfer.palletId];
        address previousDepositor = pallet.depositor;
        uint256 refund = pallet.depositAmount;
        uint256 depositTaken = msg.sender == pallet.owner ? 0 : DEPOSIT_AMOUNT;

        // Effects: release the previous deposit record.
        if (refund > 0) {
            lockedBy[previousDepositor] -= refund;
            totalLocked -= refund;
        }

        // Effects: record the new deposit, if one is due.
        if (depositTaken > 0) {
            pallet.depositor = msg.sender;
            pallet.depositAmount = depositTaken;
            lockedBy[msg.sender] += depositTaken;
            totalLocked += depositTaken;
        } else {
            pallet.depositor = address(0);
            pallet.depositAmount = 0;
        }

        // Effects: custody and statuses.
        pallet.custodian = msg.sender;
        pallet.status = depositTaken > 0 ? PalletStatus.Held : PalletStatus.AtOwner;
        transfer.status = TransferStatus.Accepted;
        delete activeTransferOf[pallet.id];

        emit TransferAccepted(
            transferId,
            pallet.id,
            msg.sender,
            depositTaken,
            previousDepositor,
            refund
        );

        // Interactions: pull the new deposit first, then refund the previous one.
        if (depositTaken > 0) {
            token.safeTransferFrom(msg.sender, address(this), depositTaken);
        }
        if (refund > 0) {
            token.safeTransfer(previousDepositor, refund);
        }
    }

    /// @dev Clears a pallet's active transfer and returns it to its resting
    ///      status: AtOwner when the owner is the custodian, otherwise Held.
    function _releasePallet(Pallet storage pallet) internal {
        delete activeTransferOf[pallet.id];
        pallet.status = pallet.custodian == pallet.owner
            ? PalletStatus.AtOwner
            : PalletStatus.Held;
    }
}
